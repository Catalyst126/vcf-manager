// vcard-writer.js
// Thin serializer: internal contact model -> vCard 3.0 (default) or 4.0 text.
// This is the only place in the app that writes vCard syntax. Every field the
// app models directly is normalized for the requested version; anything it
// does not model — PHOTO, BDAY, CATEGORIES, REV, UID, KIND, MEMBER, LABEL, or
// any other property a real-world export happens to contain — was captured
// verbatim as an "unknown line" at parse time (see vcard-parser.js) and is
// passed through here. PHOTO is the one exception, because 3.0 and 4.0 spell
// an embedded photo differently. No property is ever silently dropped.

import {
  BINARY_MEDIA_FIELDS, continuationEncoding, decodeTextProperty, escapeValue, getPropertyName, hasListSeparator, isBinaryQuotedPrintable,
  LEGACY_ANNIVERSARY, LEGACY_PREFERENCE, parsePhotoLine, parsePropertyLine, quotedPrintableBytes, validBase64,
  parsePropertyParameters, propertyGroup, removePropertyParameter, setPropertyValue, splitEscaped, splitRawProperty,
} from './vcard-parser.js'

const CRLF = '\r\n'
const FOLD_WIDTH = 75 // octets per physical line, including the leading space
// A photo over 10 MB decoded (about 14 MB base64) is not rewritten.
const MAX_WRITE_PHOTO_CHARS = Math.ceil((10 * 1024 * 1024) / 3) * 4
// of a continuation line. Code points are never split, so a multi-byte UTF-8
// character always stays in one chunk.

/** A parameter value is emitted bare only when it is an RFC token; anything
 * else (including a converted CJK label) is a quoted-string. */
function formatParamValue(value, strict = false) {
  const text = String(value ?? '').replace(/\r\n?|\n/g, ' ')
  const needsQuote = strict ? !/^[A-Za-z0-9-]+$/.test(text) : /[;:,"]/.test(text) || text !== text.trim()
  if (needsQuote) {
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  }
  return text
}

function extraParams(params) {
  return (Array.isArray(params) ? params : [])
    .filter((param) => param && param.name)
    .map((param) => `${param.name}=${formatParamValue(param.value)}`)
}

/** Serialize group names as one CATEGORIES line, escaping each name so a
 * literal comma (or backslash/semicolon/newline) survives a round trip. */
export function formatCategoriesLine(names) {
  return `CATEGORIES:${(names ?? []).map(escapeValue).join(',')}`
}

/** Serialize one canonical birthday value (YYYY-MM-DD or --MM-DD). */
export function formatBirthdayLine(value) {
  return `BDAY:${value}`
}

/** Serialize the standard vCard 4.0 ANNIVERSARY property. */
export function formatAnniversaryLine(value) {
  return `ANNIVERSARY:${escapeValue(value)}`
}

/** Serialize one JPEG photo as the required vCard 3.0 line. The writer folds
 * it with every other line when the contact is exported. */
export function formatPhotoLine(base64) {
  return `PHOTO;ENCODING=b;TYPE=JPEG:${base64}`
}

// N/ADR pack several components into one value separated by unescaped ';'.
// Each component's own content must be escaped first so a real semicolon or
// comma inside e.g. a street address doesn't get mistaken for a separator.
function joinComponents(parts) {
  return parts.map(escapeValue).join(';')
}

function typeTokens(typeStr) {
  return String(typeStr ?? '')
    .split(',')
    .map((t) => {
      const token = t.trim()
      if (!token) return ''
      // A converted custom label is stored as X-<label>. vCard TYPE values are
      // case-insensitive, but keeping the label's own case reads better and is
      // what the converter promises. Every standard token is still uppercased.
      return /^x-/i.test(token) ? token : token.toUpperCase()
    })
    .filter(Boolean)
}

function formatFieldParams(key, item, version, isUri) {
  const tokens = typeTokens(item?.type)
  const out = []
  if (version !== '4.0') {
    if (tokens.length) out.push(`TYPE=${tokens.map((token) => formatParamValue(token, true)).join(',')}`)
    if (tokens.includes('PREF') && item?.preference) out.push(`${LEGACY_PREFERENCE}=${item.preference}`)
  } else {
    const kept = []
    let pref = false
    for (const token of tokens) {
      if (token === 'PREF') pref = true
      else if (key === 'EMAIL' && token === 'INTERNET') continue
      else kept.push(token)
    }
    if (kept.length) out.push(`TYPE=${kept.map((token) => formatParamValue(token, true)).join(',')}`)
    if (pref) out.push(`PREF=${item?.preference ?? '1'}`)
    if (key === 'TEL' && isUri) out.push('VALUE=uri')
  }
  out.push(...extraParams(item?.params))
  return out.join(';')
}

function utf8Length(ch) {
  const code = ch.codePointAt(0)
  if (code < 0x80) return 1
  if (code < 0x800) return 2
  if (code < 0x10000) return 3
  return 4
}

/** Fold at 75 octets, not 75 characters, and never split a UTF-8 character.
 * The first chunk may use 75 octets; continuation chunks have a one-octet
 * leading space, so their content may use 74. */
function foldLine(line) {
  const text = String(line ?? '')
  if (text === '') return ''
  const chunks = []
  let current = ''
  let bytes = 0
  let limit = FOLD_WIDTH
  for (const ch of text) {
    const size = utf8Length(ch)
    if (bytes + size > limit) {
      chunks.push(current)
      current = ''
      limit = FOLD_WIDTH - 1
      bytes = 0
    }
    current += ch
    bytes += size
  }
  chunks.push(current)
  if (chunks.length === 1) return chunks[0]
  return chunks.map((chunk, index) => (index === 0 ? chunk : ` ${chunk}`)).join(CRLF)
}

function propertyLine(key, params, value, group) {
  const name = group ? `${group}.${key}` : key
  return foldLine(`${name}${params ? `;${params}` : ''}:${value}`)
}

export function formatPrimaryTextLine(field, header, value) {
  return `${header || `${field.toUpperCase()}:`}${escapeValue(value)}`
}

function photoGroup(line) {
  const parsed = parsePropertyLine(line)
  return parsed?.group ? `${parsed.group}.` : ''
}

function mimeForPhotoType(type) {
  const value = String(type ?? '')
    .trim()
    .toLowerCase()
  if (value === 'png') return 'image/png'
  if (value === 'gif') return 'image/gif'
  if (value === 'webp') return 'image/webp'
  if (value === 'svg' || value === 'svg+xml' || value === 'image/svg+xml') return 'image/svg+xml'
  return 'image/jpeg'
}

function typeForPhotoMime(mime) {
  const value = String(mime ?? '')
    .trim()
    .toLowerCase()
  if (value === 'image/png') return 'PNG'
  if (value === 'image/gif') return 'GIF'
  if (value === 'image/webp') return 'WEBP'
  if (value === 'image/svg+xml') return 'SVG'
  const subtype = value.startsWith('image/') ? value.slice(6) : value
  return (subtype || 'jpeg').replace(/[^a-z0-9.+_-]/gi, '').toUpperCase() || 'JPEG'
}

function base64FromBytes(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += alphabet[a >> 2]
    out += alphabet[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '='
    out += i + 2 < bytes.length ? alphabet[c & 63] : '='
  }
  return out
}

/** Percent-decode a non-base64 data-URI payload to bytes. */
function percentDecodeBytes(value) {
  const text = String(value ?? '')
  const bytes = []
  const encoder = new TextEncoder()
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16))
      i += 2
      continue
    }
    for (const byte of encoder.encode(text[i])) bytes.push(byte)
  }
  return new Uint8Array(bytes)
}

function convertPhotoLine(line, version, sourceVersion) {
  const parsed = parsePhotoLine(line)
  if (!parsed) return line
  const group = photoGroup(line)
  const value = String(parsed.value ?? '')
  const base64Value = value.replace(/\s+/g, '')
  if (base64Value.length > MAX_WRITE_PHOTO_CHARS || value.length > MAX_WRITE_PHOTO_CHARS * 2) {
    return null
  }

  if (version === '4.0') {
    if (parsed.encoding === 'quoted-printable') {
      const bytes = quotedPrintableBytes(value)
      return `${group}PHOTO:data:${mimeForPhotoType(parsed.type)};base64,${base64FromBytes(bytes)}`
    }
    if (value.slice(0, 5).toLowerCase() === 'data:') return `${group}PHOTO:${value}`
    if (parsed.valueType === 'uri' || /^[a-z][a-z0-9+.-]*:/i.test(value)) return line
    if (!base64Value) return line
    return `${group}PHOTO:data:${mimeForPhotoType(parsed.type)};base64,${base64Value}`
  }

  if (sourceVersion === '4.0' && value.slice(0, 5).toLowerCase() === 'data:') {
    const comma = value.indexOf(',')
    if (comma !== -1) {
      const header = value.slice(5, comma)
      const mime = header.split(';')[0].trim() || 'image/jpeg'
      const payload = value.slice(comma + 1)
      const base64 = /;base64(?:;|$)/i.test(header)
        ? payload.replace(/\s+/g, '')
        : base64FromBytes(percentDecodeBytes(payload))
      return `${group}PHOTO;ENCODING=b;TYPE=${typeForPhotoMime(mime)}:${base64}`
    }
  }

  return line
}

function convertQuotedPrintableLine(line) {
  try {
    return decodeTextProperty(line)
  } catch {
    return line
  }
}

function legacyMediaType(type) {
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(type)) return type.toLowerCase()
  const mediaTypes = {
    JPEG: 'image/jpeg', JPG: 'image/jpeg', PNG: 'image/png', GIF: 'image/gif',
    TIFF: 'image/tiff', BMP: 'image/bmp', WEBP: 'image/webp', SVG: 'image/svg+xml',
    WAVE: 'audio/wav', WAV: 'audio/wav', BASIC: 'audio/basic', MPEG: 'audio/mpeg',
    X509: 'application/pkix-cert', PGP: 'application/pgp-keys',
  }
  return Object.hasOwn(mediaTypes, type.toUpperCase()) ? mediaTypes[type.toUpperCase()] : ''
}

/** Rewrite the legacy header while keeping group names and extension values. */
function convertLegacyLine(line, version, report) {
  const property = splitRawProperty(line)
  if (!property) {
    report?.('Malformed line retained in the export.')
    return line
  }
  const { namePart, value } = property
  const name = getPropertyName(line)
  const params = parsePropertyParameters(line)
  const media = BINARY_MEDIA_FIELDS.has(name)
  const encoding = continuationEncoding(line, true)
  let convertedValue = value
  let types = []
  let valueType = ''
  const other = []
  for (const param of params) {
    const token = param.name.toLowerCase()
    if (['charset', 'encoding', 'base64', 'quoted-printable', '7bit', '8bit'].includes(token)) continue
    if (token === 'value') valueType = param.value.toLowerCase()
    else if (token === 'type') types.push(...param.value.split(','))
    else if (param.bare && ['inline', 'url', 'content-id', 'cid'].includes(token)) valueType = token
    else if (param.bare) types.push(param.name)
    else other.push(param)
  }
  if (['content-id', 'cid'].includes(valueType)) {
    report?.('External MIME reference preserved in legacy syntax. The referenced attachment is unavailable in the vCard.')
    return line
  }
  if (valueType === 'url') valueType = 'uri'
  if (valueType === 'inline') valueType = ''
  const binary = encoding === 'base64' ||
    (encoding === 'quoted-printable' && isBinaryQuotedPrintable(name, types[0], valueType))
  const pref = types.some((type) => type.toUpperCase() === 'PREF')
  if (version === '4.0') types = types.filter((type) => type.toUpperCase() !== 'PREF')
  const mime = media ? legacyMediaType(types[0] ?? '') : ''
  const header = []
  try {
    if (binary) {
      const payload = encoding === 'quoted-printable'
        ? base64FromBytes(quotedPrintableBytes(value))
        : value.replace(/[ \t]/g, '')
      if (!validBase64(payload)) throw new Error('Invalid or incomplete Base64 payload')
      if (name === 'PHOTO' && payload.length > MAX_WRITE_PHOTO_CHARS) {
        report?.('Omitted because it exceeds the export size limit.', false)
        return null
      }
      if (version === '4.0') {
        convertedValue = 'data:' + (mime || 'application/octet-stream') + ';base64,' + payload
        if (media && types.length && !mime) report?.('Unknown media type preserved in TYPE. The payload uses application/octet-stream.')
        if (!media) valueType = 'uri'
      } else {
        convertedValue = payload
        header.push('ENCODING=b')
      }
    } else {
      convertedValue = splitRawProperty(decodeTextProperty(line, valueType === 'uri')).value
      if (name === 'PHOTO' && /^[a-z][a-z0-9+.-]*:/i.test(convertedValue)) valueType = 'uri'
      if (['N', 'ADR', 'ORG'].includes(name)) {
        // 2.1 components are scalar strings. Later versions use list commas.
        convertedValue = convertedValue.replace(/\\[\\,;nN]|,/g, (token) => token === ',' ? '\\,' : token)
      }
    }
  } catch (error) {
    report?.(error.message + '; the original syntax was preserved in the export.')
    return line
  }
  if (version === '4.0' && media && mime) {
    types = types.slice(1)
    if (!binary) header.push('MEDIATYPE=' + mime)
  }
  if (types.length) header.unshift('TYPE=' + types.map((type) => formatParamValue(type, true)).join(','))
  if (version === '4.0' && pref) header.push('PREF=1')
  if (valueType && !(media && valueType === 'uri' && version === '4.0')) header.push('VALUE=' + formatParamValue(valueType))
  header.push(...extraParams(other))
  if (version === '4.0' && ['AGENT', 'CLASS', 'LABEL', 'MAILER', 'NAME', 'SORT-STRING', 'GEO'].includes(name)) {
    report?.('Legacy property syntax preserved. A vCard 4.0 reader may ignore it.')
  }
  if (version === '4.0' && name === 'SOUND' && !binary && !/^[a-z][a-z0-9+.-]*:/i.test(convertedValue)) {
    report?.('Text pronunciation preserved. vCard 4.0 requires a URI for SOUND.')
  }
  if (version === '3.0' && name === 'AGENT' && /^BEGIN:VCARD\\n/i.test(convertedValue)) {
    report?.('Embedded contact preserved in its original vCard version.')
  }
  return namePart + (header.length ? ';' + header.join(';') : '') + ':' + convertedValue
}

/** Regenerate only edited components so untouched lists and overflow survive. */
export function editStructuredLine(line, previous, updated, components) {
  const changed = components.map((part) => previous?.[part] !== updated?.[part])
  if (!changed.includes(true)) return line
  const decoded = convertQuotedPrintableLine(line)
  const property = splitRawProperty(decoded)
  if (!property) return ''
  const parts = splitEscaped(property.value, ';')
  for (const [index, part] of components.entries()) {
    if (changed[index]) parts[index] = escapeValue(updated?.[part])
  }
  const value = parts.join(';')
  return parts.length > components.length || hasListSeparator(value) ? setPropertyValue(decoded, value) : ''
}

/** Convert one verbatim unknown line to the target version. Kept next to the
 * writer so the export check can canonicalize its source with the exact same
 * rule. A 3.0 data-URI photo is only converted when the contact really came
 * from a 4.0 source; that keeps existing 3.0 passthrough bytes stable. */
export function convertUnknownLine(line, version, sourceVersion = '', report) {
  const text = String(line ?? '')
  const name = getPropertyName(text)
  if (sourceVersion === '2.1') {
    const converted = convertLegacyLine(text, version, report)
    if (converted === null) return null
    if (name !== 'ANNIVERSARY') return converted
    return convertUnknownLine(converted, version)
  }
  if (name === 'PHOTO') {
    if (continuationEncoding(text, false) === 'quoted-printable') {
      try {
        if (parsePhotoLine(text)?.valueType === 'uri') return decodeTextProperty(text, true)
        return convertPhotoLine(text, version, sourceVersion)
      } catch (error) {
        report?.(error.message + '; the original syntax was preserved in the export.')
        return text
      }
    }
    const converted = convertPhotoLine(text, version, sourceVersion)
    if (converted === null) report?.('Omitted because it exceeds the export size limit.', false)
    return converted
  }
  if (name === 'ANNIVERSARY' && version === '3.0') {
    return text.replace(/^((?:[^.;:]+\.)?)ANNIVERSARY(?=[;:])/i, `$1${LEGACY_ANNIVERSARY}`)
  }
  if (version === '4.0' && /;(?:charset=|encoding=|quoted-printable[:;])/i.test(text)) {
    const encoding = continuationEncoding(text, false)
    if (!encoding || encoding === 'quoted-printable' || encoding === '7bit' || encoding === '8bit') {
      try {
        return decodeTextProperty(text)
      } catch (error) {
        report?.(error.message + '; the original syntax was preserved in the export.')
      }
    }
  }
  return text
}

function serializeContact(contact, version) {
  const source = contact && typeof contact === 'object' ? contact : {}
  const n = source.n && typeof source.n === 'object' ? source.n : {}
  const tel = Array.isArray(source.tel) ? source.tel : []
  const email = Array.isArray(source.email) ? source.email : []
  const adr = Array.isArray(source.adr) ? source.adr : []
  const url = Array.isArray(source.url) ? source.url : []
  const custom = Array.isArray(source.custom) ? source.custom : []
  const unknownLines = Array.isArray(source.unknownLines) ? source.unknownLines : []

  const out = ['BEGIN:VCARD', `VERSION:${version}`]

  // Reserve linked groups before assigning names to standalone labels.
  let groupSeq = 0
  const fixedGroups = new Set([
    ...unknownLines.map(propertyGroup),
    ...(source.extraModeledLines ?? []).map(propertyGroup),
    ...Object.values(source.primaryHeaders ?? {}).map(propertyGroup),
    ...[tel, email, url, adr].flatMap((items) => items.map((item) => item?.group)),
  ].filter(Boolean).map((group) => group.toLowerCase()))
  function nextGroup() {
    let group
    do group = `item${++groupSeq}`
    while (fixedGroups.has(group))
    return group
  }
  const customGroups = new Map()

  function pushField(key, item, value, isUri = false) {
    const group = item?.group || (item?.label ? nextGroup() : '')
    out.push(propertyLine(key, formatFieldParams(key, item, version, isUri), value, group))
    if (item?.label) out.push(propertyLine('X-ABLabel', null, escapeValue(item.label), group))
  }

  const convert = (line) => convertUnknownLine(line, version, source.sourceVersion)
  function primaryHeader(field) {
    const header = source.primaryHeaders?.[field]
    return header && source.sourceVersion === '2.1' ? convert(header) : header
  }

  function pushPrimary(field, value, rawLine) {
    const header = primaryHeader(field)
    if (rawLine) out.push(foldLine(convert(rawLine)))
    else if (header || value) out.push(foldLine(formatPrimaryTextLine(field, header, value)))
  }

  for (const line of source.extraModeledLines ?? []) out.push(foldLine(convert(line)))
  pushPrimary('fn', source.fn || '(no name)')
  const name = source.nRawLine
    ? convert(source.nRawLine)
    : `${primaryHeader('n') || 'N:'}${joinComponents([n.family, n.given, n.additional, n.prefix, n.suffix])}`
  out.push(foldLine(name))
  pushPrimary('nickname', source.nickname, source.nicknameRawLine)
  pushPrimary('org', source.org, source.orgRawLine)
  pushPrimary('title', source.title)

  for (const t of tel) {
    const value = String(t?.value ?? '')
    const isUri = version === '4.0' && (t?.valueType === 'uri' || /^tel:/i.test(value)) && !/[\r\n]/.test(value)
    pushField('TEL', t, isUri ? value : escapeValue(value), isUri)
  }
  for (const e of email) pushField('EMAIL', e, escapeValue(e?.value))
  for (const a of adr) {
    const original = a?.rawLine && splitRawProperty(convertQuotedPrintableLine(a.rawLine))
    const value = original
      ? original.value
      : joinComponents([a?.poBox, a?.ext, a?.street, a?.city, a?.region, a?.postalCode, a?.country])
    pushField('ADR', a, value)
  }
  for (const u of url) {
    const value = String(u?.value ?? '')
    pushField('URL', u, /[\\\r\n]/.test(value) ? escapeValue(value) : value)
  }
  pushPrimary('note', source.note)

  for (const x of custom) {
    let group = ''
    if (x.group) {
      const key = x.group.toLowerCase()
      if (fixedGroups.has(key)) group = x.group
      else {
        if (!customGroups.has(key)) customGroups.set(key, nextGroup())
        group = customGroups.get(key)
      }
    }
    const params = formatFieldParams(x.key, x, version, false)
    out.push(propertyLine(x.key, params || null, escapeValue(x.value), group))
  }

  for (const rawLine of unknownLines) {
    const converted = convert(rawLine)
    if (converted === null) continue
    out.push(foldLine(converted))
  }

  out.push('END:VCARD')
  return out.join(CRLF)
}

/** Serialize a list of internal contact objects into one vCard file's text
 * (CRLF line endings; a trailing CRLF after the last END:VCARD). The version
 * defaults to 3.0, so existing callers get byte-identical output. */
export function serializeVCardFile(contacts, version = '3.0') {
  if (!Array.isArray(contacts) || contacts.length === 0) return ''
  const target = version === '4.0' ? '4.0' : '3.0'
  return contacts.map((contact) => serializeContact(contact, target)).join(CRLF) + CRLF
}
