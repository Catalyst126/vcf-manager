// vcard-writer.js
// Thin serializer: internal contact model -> vCard 3.0 (default) or 4.0 text.
// This is the only place in the app that writes vCard syntax. Every field the
// app models directly is normalized for the requested version; anything it
// does not model — PHOTO, BDAY, CATEGORIES, REV, UID, KIND, MEMBER, LABEL, or
// any other property a real-world export happens to contain — was captured
// verbatim as an "unknown line" at parse time (see vcard-parser.js) and is
// passed through here. PHOTO is the one exception, because 3.0 and 4.0 spell
// an embedded photo differently. No property is ever silently dropped.

import { getPropertyName, parsePhotoLine, parsePropertyLine, stripPropertyGroup } from './vcard-parser.js'

const CRLF = '\r\n'
const FOLD_WIDTH = 75 // octets per physical line, including the leading space
// A photo over 10 MB decoded (about 14 MB base64) is not rewritten.
const MAX_WRITE_PHOTO_CHARS = Math.ceil((10 * 1024 * 1024) / 3) * 4
// of a continuation line. Code points are never split, so a multi-byte UTF-8
// character always stays in one chunk.

function escapeValue(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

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

/** Serialize one ANNIVERSARY value (the standard property, vCard 4.0). The
 * vCard 3.0 writer passes this line through unchanged, like every other
 * unmodeled property. */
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

function formatFieldParams(key, typeStr, version, value, params = []) {
  const tokens = typeTokens(typeStr)
  const out = []
  if (version !== '4.0') {
    if (tokens.length) out.push(`TYPE=${tokens.map((token) => formatParamValue(token, true)).join(',')}`)
  } else {
    const kept = []
    let pref = false
    for (const token of tokens) {
      if (token === 'PREF') pref = true
      else if (key === 'EMAIL' && token === 'INTERNET') continue
      else kept.push(token)
    }
    if (kept.length) out.push(`TYPE=${kept.map((token) => formatParamValue(token, true)).join(',')}`)
    if (pref) out.push('PREF=1')
    if (key === 'TEL' && /^tel:/i.test(String(value ?? ''))) out.push('VALUE=uri')
  }
  out.push(...extraParams(params))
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

function quotedPrintableBytes(value) {
  const bytes = []
  const encoder = new TextEncoder()
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '=' && i + 2 < value.length) {
      const hex = value.slice(i + 1, i + 3)
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16))
        i += 2
        continue
      }
    }
    for (const byte of encoder.encode(ch)) bytes.push(byte)
  }
  return new Uint8Array(bytes)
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

function stripQuotes(value) {
  const text = String(value ?? '').trim()
  return text.length >= 2 && text[0] === '"' && text[text.length - 1] === '"' ? text.slice(1, -1) : text
}

/** Decode a QP value, escaping only the characters produced by hex escapes so
 * literal separators (commas in CATEGORIES) keep their syntax meaning. */
function decodeQuotedPrintableValue(value, charset) {
  const out = []
  let pending = []
  const flush = () => {
    if (!pending.length) return
    let text
    try {
      text = new TextDecoder(stripQuotes(charset) || 'utf-8', { fatal: false }).decode(new Uint8Array(pending))
    } catch {
      text = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(pending))
    }
    out.push(escapeValue(text))
    pending = []
  }
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '=' && i + 2 < value.length) {
      const hex = value.slice(i + 1, i + 3)
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        pending.push(parseInt(hex, 16))
        i += 2
        continue
      }
    }
    flush()
    out.push(value[i])
  }
  flush()
  return out.join('')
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
    if (parsed.valueType === 'uri' || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return line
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

/** Remove only the vCard 4.0-incompatible parameters (QUOTED-PRINTABLE and
 * CHARSET) from an unmodeled line. Other parameters and the value survive. */
function convertQuotedPrintableLine(line) {
  const colon = line.indexOf(':')
  if (colon === -1) return line
  const left = line.slice(0, colon)
  const semi = left.indexOf(';')
  if (semi === -1) return line

  const kept = []
  let quotedPrintable = false
  let charset = ''
  let changed = false
  for (const part of left.slice(semi + 1).split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) {
      kept.push(part)
      continue
    }
    const key = part.slice(0, eq).trim().toUpperCase()
    const value = part.slice(eq + 1).trim()
    if (key === 'ENCODING' && value.toUpperCase() === 'QUOTED-PRINTABLE') {
      quotedPrintable = true
      changed = true
      continue
    }
    if (key === 'CHARSET') {
      charset = stripQuotes(value)
      changed = true
      continue
    }
    kept.push(part)
  }

  if (!changed) return line
  const value = quotedPrintable ? decodeQuotedPrintableValue(line.slice(colon + 1), charset) : line.slice(colon + 1)
  const head = left.slice(0, semi) + (kept.length ? `;${kept.join(';')}` : '')
  return `${head}:${value}`
}

/** Convert one verbatim unknown line to the target version. Kept next to the
 * writer so the export check can canonicalize its source with the exact same
 * rule. A 3.0 data-URI photo is only converted when the contact really came
 * from a 4.0 source; that keeps existing 3.0 passthrough bytes stable. */
export function convertUnknownLine(line, version, sourceVersion = '') {
  const text = String(line ?? '')
  if (getPropertyName(text) === 'PHOTO') return convertPhotoLine(text, version, sourceVersion)
  if (version === '4.0') return convertQuotedPrintableLine(text)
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

  // Group prefixes are syntax glue, not data: each labeled field gets a fresh
  // itemN in this card, so two merged cards that both used item1 cannot
  // cross-wire their X-ABLabel lines.
  let groupSeq = 0
  const nextGroup = () => `item${++groupSeq}`
  const customGroups = new Map()

  function pushField(key, typeStr, value, label, params) {
    const group = label ? nextGroup() : ''
    out.push(propertyLine(key, formatFieldParams(key, typeStr, version, value, params), value, group))
    if (label) out.push(propertyLine('X-ABLabel', null, escapeValue(label), group))
  }

  if (!source.fnSynthesized) out.push(propertyLine('FN', null, escapeValue(source.fn)))
  if (source.nRawLine) out.push(foldLine(stripPropertyGroup(source.nRawLine)))
  else out.push(propertyLine('N', null, joinComponents([n.family, n.given, n.additional, n.prefix, n.suffix])))
  if (source.nickname) out.push(propertyLine('NICKNAME', null, escapeValue(source.nickname)))
  if (source.orgRawLine) out.push(foldLine(stripPropertyGroup(source.orgRawLine)))
  else if (source.org) out.push(propertyLine('ORG', null, escapeValue(source.org)))
  if (source.title) out.push(propertyLine('TITLE', null, escapeValue(source.title)))

  for (const t of tel) pushField('TEL', t?.type, escapeValue(t?.value), t?.label, t?.params)
  for (const e of email) pushField('EMAIL', e?.type, escapeValue(e?.value), e?.label, e?.params)
  for (const a of adr) {
    if (a?.rawLine) {
      const group = a.label ? nextGroup() : ''
      const raw = stripPropertyGroup(a.rawLine)
      out.push(foldLine(group ? `${group}.${raw}` : raw))
      if (a.label) out.push(propertyLine('X-ABLabel', null, escapeValue(a.label), group))
      continue
    }
    const value = joinComponents([a?.poBox, a?.ext, a?.street, a?.city, a?.region, a?.postalCode, a?.country])
    pushField('ADR', a?.type, value, a?.label, a?.params)
  }
  for (const u of url) pushField('URL', u?.type, escapeValue(u?.value), u?.label, u?.params)
  if (source.note) out.push(propertyLine('NOTE', null, escapeValue(source.note)))

  for (const x of custom) {
    let group = ''
    if (x.group) {
      if (!customGroups.has(x.group)) customGroups.set(x.group, nextGroup())
      group = customGroups.get(x.group)
    }
    const params = extraParams(x.params).join(';')
    out.push(propertyLine(x.key, params || null, escapeValue(x.value), group))
  }

  for (const rawLine of unknownLines) {
    const converted = convertUnknownLine(rawLine, version, source.sourceVersion)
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
