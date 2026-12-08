// vcard-parser.js
// Normalizes vCard 2.1 / 3.0 / 4.0 source files into one internal contact
// model. Every modeled property is read from its raw, unfolded line here, so
// a parameter this app does not model can never delete or garble a field, and
// quoted-printable/charset data is decoded per property.

import { newId } from './id.js'

export const PRIMARY_TEXT_FIELDS = ['fn', 'n', 'org', 'title', 'note', 'nickname']
const SIMPLE_MODELED_KEYS = new Set(PRIMARY_TEXT_FIELDS)
export const BINARY_MEDIA_FIELDS = new Set(['PHOTO', 'LOGO', 'SOUND', 'KEY'])
const TEXT_ENCODINGS = new Set(['', '7bit', '8bit', 'quoted-printable'])
const BASE64_ENCODINGS = new Set(['b', 'base64'])
const BEGIN_CARD = /^BEGIN:VCARD$/i
const END_CARD = /^END:VCARD$/i
export const LEGACY_ANNIVERSARY = 'X-VCARD-MANAGER-ANNIVERSARY'
export const LEGACY_PREFERENCE = 'X-VCARD-MANAGER-PREF'

/** Hard limits so a malformed or hostile file cannot exhaust the tab. */
export const MAX_VCARD_FILE_CHARS = 20 * 1024 * 1024
export const MAX_VCARD_LINES = 250_000
export const MAX_PROPERTIES_PER_CARD = 10_000

/** Count line breaks without allocating a line array. */
function countLineBreaks(text) {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 10) count++
    else if (code === 13) {
      count++
      if (text.charCodeAt(i + 1) === 10) i++
    }
  }
  return count
}

function stripLeadingBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Index of the first `ch` outside a quoted-string parameter value, or -1. */
function indexOutsideQuotes(text, ch) {
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '\\') i++
    else if (c === '"') quoted = !quoted
    else if (!quoted && c === ch) return i
  }
  return -1
}

/** Split on `separator` outside quoted-string parameter values. */
function splitOutsideQuotes(text, separator) {
  const parts = []
  let current = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '\\' && i + 1 < text.length) {
      current += c + text[i + 1]
      i++
    } else if (c === '"') {
      quoted = !quoted
      current += c
    } else if (!quoted && c === separator) {
      parts.push(current)
      current = ''
    } else {
      current += c
    }
  }
  parts.push(current)
  return parts
}

/** Strip the surrounding quotes from a parameter value and undo \" / \\. */
function unquoteParamValue(value) {
  const text = String(value ?? '').trim()
  if (text.length < 2 || text[0] !== '"' || text[text.length - 1] !== '"') return text
  return text.slice(1, -1).replace(/\\([\\"])/g, '$1')
}

/** Unfold RFC 2425/6350 line continuations (a line starting with a single
 * space or tab is a continuation of the previous line), normalize line
 * endings, strip BOMs and join quoted-printable soft line breaks. */
function unfoldLines(text) {
  const source = stripLeadingBom(String(text ?? ''))
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')

  const lines = []
  let previous = ''
  let chunks
  let tail = ''
  let encoding
  let headerComplete = false
  let legacy = false
  let blank = false
  for (const rawLine of rawLines) {
    const line = stripLeadingBom(rawLine)
    const folded = /^[ \t]/.test(line)
    // A whitespace-only fold can carry payload (for example, a space in NOTE).
    if (!line || (!folded && !line.trim())) {
      blank = true
      continue
    }
    if (previous && !blank) {
      const content = folded ? line.slice(1) : line
      if (encoding === undefined && (folded || tail.endsWith('=') || !line.includes(':'))) {
        const candidate = chunks ? chunks.join('') : previous
        headerComplete = splitRawProperty(candidate) !== null
        encoding = continuationEncoding(candidate, legacy)
      }
      if (encoding === 'quoted-printable' && tail.endsWith('=')) {
        // Indented physical lines can also be folds in the middle of =HH.
        const transportFold = folded && (!legacy || /^[\dA-Fa-f]{2}/.test(content))
        if (!transportFold && (folded || !isPropertyStart(content))) {
          chunks ??= [previous]
          chunks[chunks.length - 1] = tail.slice(0, -1)
          chunks.push(content)
          tail = content
          continue
        }
      }
      if (folded || (encoding === 'base64' && isBase64Continuation(line))) {
        chunks ??= [previous]
        tail = folded ? content : content.trim()
        chunks.push(tail)
        // The folded section may have completed the property header.
        if (!headerComplete && content.includes(':')) encoding = undefined
        continue
      }
    }
    if (previous) lines.push(chunks ? chunks.join('') : previous)
    if (/^BEGIN:VCARD$/i.test(line.trim())) legacy = false
    if (/^VERSION:2\.1\s*$/i.test(line)) legacy = true
    previous = line
    tail = line
    chunks = undefined
    encoding = undefined
    headerComplete = false
    blank = false
  }
  if (previous) lines.push(chunks ? chunks.join('') : previous)
  return lines
}

export function isPropertyStart(line) {
  return /^[\w-]+(?:\.[\w-]+)?[;:]/.test(line)
}

export function isBase64Continuation(line) {
  return /^(?=[A-Za-z0-9+/=])[A-Za-z0-9+/]*={0,2}[ \t]*$/.test(line)
}

function implicitBase64(parsed, legacy) {
  const key = parsed.key.toUpperCase()
  return legacy && BINARY_MEDIA_FIELDS.has(key) && (key === 'PHOTO' || key === 'LOGO' || !!parsed.params.type) &&
    ['', 'inline'].includes(parsed.params.valueType) && (!parsed.value || isBase64Continuation(parsed.value))
}

export function isBinaryQuotedPrintable(name, type, valueType) {
  return ['', 'inline', 'binary'].includes(valueType) &&
    BINARY_MEDIA_FIELDS.has(name) && (name !== 'SOUND' || !!type)
}

export function continuationEncoding(line, legacy) {
  const parsed = parseLine(line)
  if (!parsed) return ''
  const { encoding } = parsed.params
  if (BASE64_ENCODINGS.has(encoding) || (!encoding && implicitBase64(parsed, legacy))) return 'base64'
  return encoding
}

function parseParams(paramsRaw) {
  // paramsRaw looks like ";TYPE=CELL,PREF" or ";CELL;PREF" (2.1 style) or
  // ";TYPE=cell" (4.0 lowercase). Returns the modeled parameters plus any
  // parameter this app does not model, so the writer can re-emit it.
  const out = { type: '', encoding: '', charset: '', valueType: '', preference: '', extra: [] }
  if (!paramsRaw) return out
  const parts = splitOutsideQuotes(paramsRaw, ';').filter(Boolean)
  const types = []
  for (const part of parts) {
    const eq = indexOutsideQuotes(part, '=')
    if (eq === -1) {
      const token = part.trim().toLowerCase()
      if (TEXT_ENCODINGS.has(token) || token === 'base64') out.encoding = token
      else if (['inline', 'url', 'content-id', 'cid'].includes(token)) out.valueType = token
      else types.push(token)
      continue
    }
    const key = part.slice(0, eq).trim().toUpperCase()
    const val = unquoteParamValue(part.slice(eq + 1))
    if (key === 'TYPE') {
      types.push(...splitOutsideQuotes(val, ',').map((v) => v.trim().toLowerCase()).filter(Boolean))
    } else if (key === 'PREF' || key === LEGACY_PREFERENCE) {
      // vCard 4.0 writes preference as a separate PREF=1 parameter while 3.0
      // uses TYPE=PREF. Normalizing it into the type list keeps it across a
      // version round trip; PREF=0 means "no preference" and is ignored.
      if (/^(?:[1-9][0-9]?|100)$/.test(val)) {
        if (!types.includes('pref')) types.push('pref')
        out.preference = val
      }
    } else if (key === 'ENCODING') {
      out.encoding = val.toLowerCase()
    } else if (key === 'CHARSET') {
      out.charset = val
    } else if (key === 'VALUE') {
      out.valueType = val.toLowerCase()
    } else {
      out.extra.push({ name: key, value: val })
    }
  }
  out.type = types.join(', ')
  return out
}

/** Parse a single "KEY[;params]:value" line into { key, group, params, value }.
 * A property-group prefix (item1.TEL) is split off the name: the group carries
 * no data on its own, but it is what links a property to its X-ABLabel line. */
function parseLine(line) {
  const idx = indexOutsideQuotes(line, ':')
  if (idx === -1) return null
  const left = line.slice(0, idx)
  const value = line.slice(idx + 1)
  const semi = indexOutsideQuotes(left, ';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const paramsRaw = semi === -1 ? '' : left.slice(semi)
  const dot = namePart.indexOf('.')
  const group = dot === -1 ? '' : namePart.slice(0, dot).trim()
  const key = (dot === -1 ? namePart : namePart.slice(dot + 1)).trim()
  return { key, group, params: parseParams(paramsRaw), value }
}

/** Reverse of the writer's escapeValue: \\ \, \; \n -> their literal chars. */
function unescapeValue(value) {
  return String(value ?? '').replace(/\\([\\,;nN])/g, (_, ch) => {
    if (ch === 'n' || ch === 'N') return '\n'
    return ch
  })
}

export function escapeValue(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&')
}

function decodeBytes(bytes, charset) {
  const label = charset || 'UTF-8'
  if (/^(?:iso[-_]?8859-1|latin-?1|l1)$/i.test(label)) {
    // WHATWG aliases these labels to Windows-1252. Versit uses IANA charsets.
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return text
  }
  let decoder
  try {
    decoder = new TextDecoder(label, { fatal: true, ignoreBOM: true })
  } catch {
    throw new Error('Unsupported charset ' + label.slice(0, 60))
  }
  try {
    if (/^(?:us-)?ascii$/i.test(label) && bytes.some((byte) => byte > 127)) throw new Error()
    return decoder.decode(bytes)
  } catch {
    throw new Error('Invalid bytes for ' + label.slice(0, 60))
  }
}

const INVALID_QP = /=(?![0-9a-f]{2})/i

export function quotedPrintableBytes(value) {
  if (INVALID_QP.test(value)) throw new Error('Malformed quoted-printable escape or missing continuation')
  if (/[^\x00-\x7f]/.test(value)) throw new Error('Non-ASCII octets in quoted-printable data')
  const bytes = new Uint8Array(value.length)
  let length = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '=') {
      bytes[length++] = parseInt(value.slice(i + 1, i + 3), 16)
      i += 2
    } else {
      bytes[length++] = value.charCodeAt(i)
    }
  }
  return bytes.subarray(0, length)
}

function byteStringToBytes(value) {
  const bytes = new Uint8Array(value.length)
  for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i)
  return bytes
}

/** Leave literal delimiters and vCard escapes in place. Escape delimiters
 * produced by transfer decoding so they remain part of their original value. */
export function decodeQuotedPrintable(value, charset) {
  if (!value.includes('=')) return value
  if (INVALID_QP.test(value)) throw new Error('Malformed quoted-printable escape or missing continuation')
  return value.split(/(\\[\\,;nN]|[,;])/g).map((part, index) => {
    if (index % 2 || !part.includes('=')) return part
    return part.replace(/[\x00-\x7f]+/g, (chunk) =>
      chunk.includes('=') ? decodeBytes(quotedPrintableBytes(chunk), charset)
        .replace(/\\/g, '\\\\')
        .replace(/\r\n?|\n/g, '\\n')
        .replace(/[,;]/g, '\\$&') : chunk)
  }).join('')
}

export function validBase64(value) {
  return !!value && /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0
}

/** Split on an unescaped separator only — "a\;b;c" splits into ["a;b", "c"],
 * not three parts. Used for N/ADR/ORG's semicolon-separated components. */
export function splitEscaped(value, separator) {
  const parts = []
  let current = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\' && i + 1 < value.length) {
      current += ch + value[i + 1]
      i++
    } else if (ch === separator) {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  parts.push(current)
  return parts
}

export function hasListSeparator(value) {
  return value.includes(',') && splitEscaped(value, ',').length > 1
}

// The model stores decoded values. Keep the rest of the header for export
// without reapplying the source encoding to the regenerated value.
function primaryHeader(line, parsed) {
  const { namePart, paramsRaw } = splitRawProperty(
    parsed.params.charset || TEXT_ENCODINGS.has(parsed.params.encoding) && parsed.params.encoding
      ? stripTextEncoding(line) : line)
  const explicitEmpty = !parsed.value && !/^(FN|N)$/i.test(parsed.key)
  return parsed.group || paramsRaw || explicitEmpty ? `${namePart}${paramsRaw ? `;${paramsRaw}` : ''}:` : ''
}

function splitAdr(value) {
  // POBox;Ext;Street;City;Region;PostalCode;Country
  const rawParts = splitEscaped(value, ';')
  const parts = rawParts.map(unescapeValue)
  while (parts.length < 7) parts.push('')
  return {
    overflow: rawParts.length > 7,
    adr: {
      poBox: parts[0] || '',
      ext: parts[1] || '',
      street: parts[2] || '',
      city: parts[3] || '',
      region: parts[4] || '',
      postalCode: parts[5] || '',
      country: parts[6] || '',
    },
  }
}

export function adrToDisplay(adr) {
  return [adr.street, adr.city, [adr.region, adr.postalCode].filter(Boolean).join(' '), adr.country]
    .filter(Boolean)
    .join(', ')
}

function addExtras(item, params) {
  if (params.extra.length) item.params = params.extra
  if (params.preference && params.preference !== '1') item.preference = params.preference
  return item
}

function stripTextEncoding(line) {
  return ['CHARSET', 'ENCODING', 'QUOTED-PRINTABLE', '7BIT', '8BIT']
    .reduce((result, name) => removePropertyParameter(result, name), line)
}

function recoverByteProperty(line, parsed) {
  const { charset, encoding } = parsed.params
  if (encoding === 'quoted-printable') {
    return setPropertyValue(line, escapeHighBytes(parsed.value))
  }
  if (!TEXT_ENCODINGS.has(encoding)) throw new Error('Unsupported encoding for raw bytes')
  const value = decodeBytes(byteStringToBytes(parsed.value), charset)
  return setPropertyValue(stripTextEncoding(line), value)
}

function escapeHighBytes(value) {
  return value.replace(/[\x80-\xff]/g, (ch) => '=' + ch.charCodeAt(0).toString(16).toUpperCase())
}

function preserveByteProperty(line, parsed) {
  const { namePart, paramsRaw } = splitRawProperty(line)
  if (parsed.params.encoding === 'quoted-printable') return setPropertyValue(line, escapeHighBytes(parsed.value))
  if (!TEXT_ENCODINGS.has(parsed.params.encoding)) return line
  const head = removePropertyParameter(removePropertyParameter(removePropertyParameter(
    namePart + (paramsRaw ? ';' + paramsRaw : '') + ':', 'ENCODING'), '7BIT'), '8BIT')
  return head.slice(0, -1) + ';ENCODING=QUOTED-PRINTABLE:' + escapeHighBytes(parsed.value.replace(/=/g, '=3D'))
}

/** Parse one contact block (array of unfolded lines + raw source text). */
function parseContactBlock(lines, rawText, byteEncoded, reportIssue) {
  const sourceVersion = lines.find((line) => /^VERSION:/i.test(line))?.slice(8).trim() || 'unknown'
  const legacy = sourceVersion === '2.1'
  const tel = []
  const email = []
  const adr = []
  const url = []
  const custom = []
  const unknownLines = []
  const extraModeledLines = []
  const primaryLines = new Map()
  const primaryHeaders = {}
  const groupItems = new Map()
  const pendingLabels = [] // itemN.X-ABLabel lines, resolved once every item exists

  let fn = ''
  let nParts = ['']
  let nRawLine = ''
  let org = ''
  let orgRawLine = ''
  let title = ''
  let note = ''
  let nickname = ''
  let nicknameRawLine = ''

  for (let line of lines) {
    // A malformed structural marker is not card data: re-emitting it verbatim
    // would inject an extra BEGIN/END:VCARD boundary into the export.
    const propertyName = getPropertyName(line)
    if (propertyName === 'BEGIN' || propertyName === 'END') {
      reportIssue(propertyName, 'Invalid card marker; retained in the source view only.')
      continue
    }
    if (propertyName === 'VERSION') continue
    let parsed = parseLine(line)
    if (!parsed) {
      unknownLines.push(line) // malformed/colon-less line — keep verbatim rather than dropping it
      reportIssue('Unrecognized line', 'Missing property separator; the original line was retained.')
      continue
    }
    const keyLower = parsed.key.toLowerCase()
    const field = (parsed.group ? parsed.group + '.' : '') + parsed.key.toUpperCase()
    const modeled = SIMPLE_MODELED_KEYS.has(keyLower) || ['tel', 'email', 'adr', 'url'].includes(keyLower)
    const { encoding, valueType } = parsed.params
    const binary = BASE64_ENCODINGS.has(encoding) || (!encoding && implicitBase64(parsed, legacy))
    try {
      if (byteEncoded && /[^\x00-\x7f]/.test(parsed.value)) {
        line = recoverByteProperty(line, parsed)
        parsed = parseLine(line)
      }
      if (binary) {
        const payload = parsed.value.replace(/[ \t]/g, '')
        if (!validBase64(payload)) throw new Error('Invalid or incomplete Base64 payload')
        if (modeled && legacy) {
          const value = decodeBytes(byteStringToBytes(atob(payload)), parsed.params.charset)
          line = setPropertyValue(stripTextEncoding(line), value.replace(/\r\n?|\n/g, '\\n'))
          parsed = parseLine(line)
        } else {
          unknownLines.push(line)
          continue
        }
      } else if (!TEXT_ENCODINGS.has(encoding)) {
        throw new Error('Unsupported encoding ' + encoding.slice(0, 60))
      } else if (encoding === 'quoted-printable') {
        if (isBinaryQuotedPrintable(propertyName, parsed.params.type, valueType)) {
          quotedPrintableBytes(parsed.value)
          unknownLines.push(line)
          continue
        }
        parsed.value = decodeQuotedPrintable(parsed.value, parsed.params.charset)
      }
    } catch (error) {
      unknownLines.push(byteEncoded && /[^\x00-\x7f]/.test(parsed.value) ? preserveByteProperty(line, parsed) : line)
      reportIssue(field, error.message + '; the original value was retained.')
      continue
    }

    // Opaque vendor and externally referenced values keep their wire syntax.
    if ((legacy || keyLower.startsWith('x-')) && valueType && !['inline', 'text'].includes(valueType) &&
        !(['uri', 'url'].includes(valueType) && ['tel', 'url'].includes(keyLower))) {
      unknownLines.push(line)
      if (modeled) reportIssue(field, 'External or unsupported value type; the original value was retained.')
      continue
    }
    if (keyLower.startsWith('x-') && valueType === 'text') parsed.params.extra.unshift({ name: 'VALUE', value: 'text' })

    if (SIMPLE_MODELED_KEYS.has(keyLower)) {
      const previous = primaryLines.get(keyLower)
      if (previous) extraModeledLines.push(previous)
      primaryLines.set(keyLower, line)
      const header = primaryHeader(line, parsed)
      if (header) primaryHeaders[keyLower] = header
      else delete primaryHeaders[keyLower]
    }

    if (keyLower === 'x-ablabel' && parsed.group) {
      pendingLabels.push(parsed)
      continue
    }

    if (keyLower === 'fn') {
      fn = unescapeValue(parsed.value)
      continue
    }
    if (keyLower === 'n') {
      nParts = splitEscaped(parsed.value, ';').map(unescapeValue)
      nRawLine = nParts.length > 5 || (!legacy && hasListSeparator(parsed.value)) ? line : ''
      continue
    }
    if (keyLower === 'org') {
      const parts = splitEscaped(parsed.value, ';').map(unescapeValue)
      org = parts.filter(Boolean).join('; ')
      orgRawLine = parts.length > 1 ? line : ''
      continue
    }
    if (keyLower === 'title') {
      title = unescapeValue(parsed.value)
      continue
    }
    if (keyLower === 'note') {
      note = unescapeValue(parsed.value)
      continue
    }
    if (keyLower === 'nickname') {
      nickname = unescapeValue(parsed.value)
      nicknameRawLine = hasListSeparator(parsed.value) ? line : ''
      continue
    }

    let modeledItem = null
    if (keyLower === 'tel') {
      modeledItem = { id: newId('tel'), value: unescapeValue(legacy ? parsed.value : parsed.value.trim()), type: parsed.params.type }
      if (['uri', 'url'].includes(valueType) && !/^tel:/i.test(modeledItem.value)) modeledItem.valueType = 'uri'
      tel.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'email') {
      modeledItem = { id: newId('email'), value: unescapeValue(legacy ? parsed.value : parsed.value.trim()), type: parsed.params.type }
      email.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'url') {
      modeledItem = { id: newId('url'), value: unescapeValue(legacy ? parsed.value : parsed.value.trim()), type: parsed.params.type }
      url.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'adr') {
      const split = splitAdr(parsed.value)
      modeledItem = { id: newId('adr'), type: parsed.params.type, ...split.adr, display: adrToDisplay(split.adr) }
      if (split.overflow || (!legacy && hasListSeparator(parsed.value))) modeledItem.rawLine = legacy
        ? setPropertyValue(stripTextEncoding(line), parsed.value.replace(/\\[\\,;nN]|,/g, (token) => token === ',' ? '\\,' : token))
        : line
      adr.push(addExtras(modeledItem, parsed.params))
    } else if (parsed.key.toUpperCase() === LEGACY_ANNIVERSARY) {
      unknownLines.push(line.replace(new RegExp(`^((?:[^.;:]+\\.)?)${LEGACY_ANNIVERSARY}(?=[;:])`, 'i'), '$1ANNIVERSARY'))
    } else if (parsed.key.toUpperCase().startsWith('X-')) {
      const item = { id: newId('x'), key: parsed.key, group: parsed.group, value: unescapeValue(parsed.value) }
      if (parsed.params.type) item.type = parsed.params.type
      custom.push(addExtras(item, parsed.params))
    } else if (!SIMPLE_MODELED_KEYS.has(keyLower)) {
      unknownLines.push(line)
    }
    if (modeledItem && parsed.group) {
      const key = parsed.group.toLowerCase()
      if (!groupItems.has(key)) groupItems.set(key, [])
      groupItems.get(key).push({ item: modeledItem, group: parsed.group })
    }
  }

  // Apple-style labels: item1.TEL is followed by item1.X-ABLabel:Mobile. The
  // label belongs to that property, not to the custom-field list. A label with
  // no modeled target (e.g. item5.X-ABDATE) stays a custom field so its group
  // link survives export.
  for (const label of pendingLabels) {
    const value = unescapeValue(label.value)
    const items = groupItems.get(label.group.toLowerCase())
    const target = items?.length === 1 ? items[0].item : null
    if (target && value && !target.label && !label.params.extra.length && !label.params.type) {
      target.label = value
    } else {
      const item = { id: newId('x'), key: label.key, group: label.group, value }
      if (label.params.type) item.type = label.params.type
      custom.push(addExtras(item, label.params))
    }
  }

  const linkedGroups = new Set([
    ...unknownLines.map(propertyGroup),
    ...extraModeledLines.map(propertyGroup),
    ...Object.values(primaryHeaders).map(propertyGroup),
    ...custom.map((item) => item.group),
  ].filter(Boolean).map((group) => group.toLowerCase()))
  for (const [key, items] of groupItems) {
    if (items.length === 1 && !linkedGroups.has(key)) continue
    for (const { item, group } of items) item.group = group
  }

  const fnSynthesized = !fn
  if (fnSynthesized) {
    // fallback: derive from N, or first email/tel, so a row is never blank
    fn = [nParts[1], nParts[0]].filter(Boolean).join(' ') || email[0]?.value || tel[0]?.value || '(no name)'
  }

  return {
    id: newId('c'),
    sourceVersion,
    fn,
    fnSynthesized,
    n: {
      family: nParts[0] || '',
      given: nParts[1] || '',
      additional: nParts[2] || '',
      prefix: nParts[3] || '',
      suffix: nParts[4] || '',
    },
    nRawLine,
    org,
    orgRawLine,
    title,
    nickname,
    ...(nicknameRawLine ? { nicknameRawLine } : {}),
    note,
    tel,
    email,
    adr,
    url,
    custom,
    unknownLines,
    ...(Object.keys(primaryHeaders).length ? { primaryHeaders } : {}),
    ...(extraModeledLines.length ? { extraModeledLines } : {}),
    raw: rawText,
  }
}

/** The uppercase property name of a raw vCard line, or '' for a line with no
 * colon. Handles parameters (BDAY;VALUE=date:) and a property-group prefix
 * (item1.CATEGORIES:), both of which real exports contain. */
export function getPropertyName(line) {
  const text = String(line ?? '')
  const colon = text.indexOf(':')
  if (colon === -1) return ''
  const left = text.slice(0, colon)
  const semi = left.indexOf(';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const name = namePart.slice(namePart.lastIndexOf('.') + 1).trim()
  return name.toUpperCase()
}

/** Split a raw property line into its group prefix, uppercase property name,
 * and unescaped value. The group prefix is only recognized when it matches
 * the vCard property-group shape (letters, digits, hyphen, then a dot).
 * Returns null for a line with no colon. */
export function parsePropertyLine(line) {
  const parts = splitRawProperty(line)
  if (!parts) return null
  const { namePart } = parts
  const dot = /^[A-Za-z0-9-]+\./.exec(namePart)
  const group = dot ? dot[0].slice(0, -1) : ''
  const name = (dot ? namePart.slice(dot[0].length) : namePart).trim().toUpperCase()
  return { group, name, value: unescapeValue(readTextWireValue(parts).trim()) }
}

function readTextWireValue(parts) {
  if (!parts.paramsRaw) return parts.value
  const { encoding, charset } = parseParams(parts.paramsRaw)
  if (encoding !== 'quoted-printable') return parts.value
  try {
    return decodeQuotedPrintable(parts.value, charset)
  } catch {
    return parts.value
  }
}

/** Remove a leading property-group prefix (item1.TEL -> TEL) from a raw line.
 * The line itself is never removed; lines without a usable prefix are
 * returned unchanged. */
export function stripPropertyGroup(line) {
  const text = String(line ?? '')
  const colon = text.indexOf(':')
  if (colon === -1) return text
  const left = text.slice(0, colon)
  const semi = left.indexOf(';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  if (!/^[A-Za-z0-9-]+\./.test(namePart)) return text
  return namePart.replace(/^[A-Za-z0-9-]+\./, '') + left.slice(namePart.length) + text.slice(colon)
}

/** Split a raw line at its first colon without unescaping the value. Returns
 * null for a line with no colon. */
export function splitRawProperty(line) {
  const text = String(line ?? '')
  const colon = indexOutsideQuotes(text, ':')
  if (colon === -1) return null
  const left = text.slice(0, colon)
  const semi = indexOutsideQuotes(left, ';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const paramsRaw = semi === -1 ? '' : left.slice(semi + 1)
  return { namePart, paramsRaw, value: text.slice(colon + 1) }
}

export function propertyGroup(line) {
  const name = splitRawProperty(line)?.namePart ?? ''
  const dot = name.indexOf('.')
  return dot < 0 ? '' : name.slice(0, dot)
}

/** Parameters of a raw line as [{ name, value }]. Names are uppercase; a bare
 * vCard 2.1 token such as ";CELL" is marked bare. Order is preserved. */
export function parsePropertyParameters(line) {
  const parts = splitRawProperty(line)
  if (!parts || !parts.paramsRaw) return []
  const out = []
  for (const part of splitOutsideQuotes(parts.paramsRaw, ';')) {
    if (!part) continue
    const eq = indexOutsideQuotes(part, '=')
    if (eq === -1) out.push({ name: part.trim().toUpperCase(), value: '', bare: true })
    else out.push({ name: part.slice(0, eq).trim().toUpperCase(), value: unquoteParamValue(part.slice(eq + 1)) })
  }
  return out
}

/** Remove one named parameter from a raw line, leaving every other parameter,
 * the group prefix and the value untouched. Returns the line unchanged when
 * the parameter is absent. */
export function removePropertyParameter(line, name) {
  const parts = splitRawProperty(line)
  if (!parts || !parts.paramsRaw) return String(line ?? '')
  const target = String(name ?? '').trim().toUpperCase()
  const kept = []
  for (const part of splitOutsideQuotes(parts.paramsRaw, ';')) {
    if (!part) continue
    const eq = indexOutsideQuotes(part, '=')
    const key = (eq === -1 ? part : part.slice(0, eq)).trim().toUpperCase()
    if (key !== target) kept.push(part)
  }
  const head = parts.namePart + (kept.length ? `;${kept.join(';')}` : '')
  return `${head}:${parts.value}`
}

/** Replace the value of a raw line, keeping its name, group and parameters. */
export function setPropertyValue(line, value) {
  const text = String(line ?? '')
  const colon = indexOutsideQuotes(text, ':')
  if (colon === -1) return text
  return `${text.slice(0, colon)}:${String(value ?? '')}`
}

/** True when a raw line is a CATEGORIES property, optionally written with a
 * property-group prefix (item1.CATEGORIES:) and/or parameters
 * (CATEGORIES;TYPE=...:). The property name is matched case-insensitively. */
export function isCategoriesLine(line) {
  return getPropertyName(line) === 'CATEGORIES'
}

/** Parse one CATEGORIES line into its unescaped group names. The values are
 * comma-separated, with a literal comma written as `\,`. Returns [] for a
 * line that isn't CATEGORIES. */
export function parseCategoriesLine(line) {
  if (!isCategoriesLine(line)) return []
  const parts = splitRawProperty(line)
  return parts ? splitEscaped(readTextWireValue(parts), ',').map(unescapeValue) : []
}

/** True when a raw line is a BDAY property, optionally grouped and/or with
 * parameters. The name is matched case-insensitively. */
export function isBirthdayLine(line) {
  return getPropertyName(line) === 'BDAY'
}

/** The raw value of a BDAY line, or '' for a line that isn't BDAY. */
export function parseBirthdayLine(line) {
  if (!isBirthdayLine(line)) return ''
  return parsePropertyLine(line)?.value ?? ''
}

/** True when a raw line is a PHOTO property, optionally grouped and/or with
 * parameters. The name is matched case-insensitively. */
export function isPhotoLine(line) {
  return getPropertyName(line) === 'PHOTO'
}

/** Parse the parameters and value of a PHOTO line. Returns null for a line
 * that isn't PHOTO. Whether the value is data, a link, or invalid is decided
 * by media-fields.js. */
export function parsePhotoLine(line) {
  if (!isPhotoLine(line)) return null
  const parsed = parseLine(line)
  if (!parsed) return null
  const { type, charset } = parsed.params
  const valueType = parsed.params.valueType === 'url' ? 'uri' : parsed.params.valueType
  let value = parsed.value.trim()
  let { encoding } = parsed.params
  if (valueType === 'uri' && encoding === 'quoted-printable') {
    try {
      value = unescapeValue(decodeQuotedPrintable(value, charset))
      encoding = ''
    } catch {
      // Keep the source reference when the import warning reports a failed decode.
    }
  }
  return { value, encoding, type, valueType }
}

/** Decode a retained text line for export. A failed decode leaves the caller
 * with the original line and the reason it could not be converted. */
export function decodeTextProperty(line, uri = false) {
  const parsed = parseLine(line)
  if (!parsed) return line
  const { encoding, charset } = parsed.params
  if (!TEXT_ENCODINGS.has(encoding)) throw new Error('Unsupported encoding ' + encoding.slice(0, 60))
  if (encoding === 'quoted-printable') {
    const value = decodeQuotedPrintable(parsed.value, charset)
    if (uri && /[\r\n]/.test(unescapeValue(value))) throw new Error('Decoded URI contains a newline')
    return setPropertyValue(stripTextEncoding(line), uri ? unescapeValue(value) : value)
  }
  return charset || encoding ? stripTextEncoding(line) : line
}

/** Parse a full .vcf file's text into { contacts, warnings }. */
export function parseVCardFile(text, { byteEncoded = false } = {}) {
  const source = typeof text === 'string' ? text : String(text ?? '')
  if (source.length > MAX_VCARD_FILE_CHARS) {
    return {
      contacts: [],
      warnings: [
        `File is too large to open (limit ${Math.round(MAX_VCARD_FILE_CHARS / (1024 * 1024))} MB).`,
      ],
      versionsSeen: [],
    }
  }
  if (countLineBreaks(source) > MAX_VCARD_LINES) {
    return {
      contacts: [],
      warnings: [`File has too many lines to open (limit ${MAX_VCARD_LINES}).`],
      versionsSeen: [],
    }
  }

  const lines = unfoldLines(source)
  const blocks = []
  const warnings = []
  let current = null
  let currentRaw = []
  let overflow = false
  let cardNumber = 0
  let legacy = false

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index]
    if (current && legacy && /^(?:[\w-]+\.)?AGENT[;:]/i.test(line)) {
      const agent = splitRawProperty(line)
      const embedded = agent && BEGIN_CARD.test(agent.value.trim())
      if (embedded || (agent?.value === '' && BEGIN_CARD.test(lines[index + 1]?.trim()))) {
        const original = [line]
        const nested = []
        let depth = embedded ? 1 : 0
        if (embedded) nested.push(agent.value)
        do {
          const entry = lines[++index]
          if (entry === undefined) break
          original.push(entry)
          nested.push(entry)
          if (BEGIN_CARD.test(entry.trim())) depth++
          if (END_CARD.test(entry.trim())) depth--
        } while (depth > 0)
        if (!overflow) {
          line = setPropertyValue(line, escapeValue(nested.join('\n') + '\n'))
          for (const entry of original) currentRaw.push(entry)
          current.push(line)
        }
        if (!overflow && currentRaw.length > MAX_PROPERTIES_PER_CARD + 1) {
          overflow = true
          warnings.push('Contact ' + cardNumber + ' exceeded the property limit while reading AGENT and was skipped.')
        }
        continue
      }
    }
    if (BEGIN_CARD.test(line.trim())) {
      // A nested BEGIN closes the previous unterminated block instead of
      // discarding it.
      if (current && !overflow) blocks.push({ lines: current, raw: currentRaw.join('\n'), cardNumber })
      cardNumber++
      current = []
      currentRaw = [line]
      overflow = false
      legacy = false
    } else if (END_CARD.test(line.trim())) {
      if (current && !overflow) {
        currentRaw.push(line)
        blocks.push({ lines: current, raw: currentRaw.join('\n'), cardNumber })
      }
      current = null
      overflow = false
    } else if (current) {
      if (!overflow) {
        if (/^VERSION:2\.1\s*$/i.test(line)) legacy = true
        current.push(line)
        currentRaw.push(line)
        if (currentRaw.length > MAX_PROPERTIES_PER_CARD + 1) {
          overflow = true
          warnings.push(`A card with more than ${MAX_PROPERTIES_PER_CARD} properties was skipped.`)
        }
      }
    }
  }
  if (current && !overflow) blocks.push({ lines: current, raw: currentRaw.join('\n'), cardNumber })

  let omittedWarnings = 0
  const contacts = blocks.map((block) => {
    const issues = []
    const contact = parseContactBlock(block.lines, block.raw, byteEncoded, (field, reason) => {
      if (warnings.length + issues.length < 100) issues.push(field.slice(0, 80) + ' · ' + reason)
      else omittedWarnings++
    })
    for (const issue of issues) {
      warnings.push('Import · Contact ' + block.cardNumber + ' (' + contact.fn.replace(/\s+/g, ' ').slice(0, 80) + ') · ' + issue)
    }
    return contact
  })
  const versionsSeen = new Set(contacts.map((c) => c.sourceVersion))
  if (omittedWarnings) warnings.push(omittedWarnings + ' additional import warnings.')
  if (contacts.length === 0 && warnings.length === 0) {
    warnings.push('No BEGIN:VCARD / END:VCARD blocks were found in this file.')
  }

  return { contacts, warnings, versionsSeen: [...versionsSeen] }
}
