// vcard-parser.js
// Normalizes vCard 2.1 / 3.0 / 4.0 source files into one internal contact
// model. Every modeled property is read from its raw, unfolded line here, so
// a parameter this app does not model can never delete or garble a field, and
// quoted-printable/charset data is decoded per property.

import { newId } from './id.js'

const SIMPLE_MODELED_KEYS = new Set(['fn', 'n', 'org', 'title', 'note', 'nickname'])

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
  return text.slice(1, -1).replace(/\\(.)/g, '$1')
}

/** Unfold RFC 2425/6350 line continuations (a line starting with a single
 * space or tab is a continuation of the previous line), normalize line
 * endings, strip BOMs and join quoted-printable soft line breaks. */
function unfoldLines(text) {
  const source = stripLeadingBom(String(text ?? ''))
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')

  // First remove transport folding. This must run before QP soft breaks so a
  // folded "=41" is not mistaken for a line that ends in a soft break.
  const folded = []
  for (const rawLine of rawLines) {
    const line = stripLeadingBom(rawLine)
    if ((line.startsWith(' ') || line.startsWith('\t')) && folded.length > 0) {
      folded[folded.length - 1] += line.slice(1)
    } else if (line.trim() !== '') {
      folded.push(line)
    }
  }

  // Then join quoted-printable soft line breaks. Structural lines are never
  // absorbed, so a truncated file still ends at END:VCARD.
  const lines = []
  for (let i = 0; i < folded.length; i++) {
    let line = folded[i]
    while (
      line.endsWith('=') &&
      /ENCODING=QUOTED-PRINTABLE/i.test(line.slice(0, line.indexOf(':') === -1 ? line.length : line.indexOf(':'))) &&
      i + 1 < folded.length &&
      !/^(BEGIN|END):VCARD\s*$/i.test(folded[i + 1].trim())
    ) {
      line = line.slice(0, -1) + folded[i + 1]
      i++
    }
    lines.push(line)
  }
  return lines
}

function parseParams(paramsRaw) {
  // paramsRaw looks like ";TYPE=CELL,PREF" or ";CELL;PREF" (2.1 style) or
  // ";TYPE=cell" (4.0 lowercase). Returns the modeled parameters plus any
  // parameter this app does not model, so the writer can re-emit it.
  const out = { type: '', encoding: '', charset: '', valueType: '', extra: [] }
  if (!paramsRaw) return out
  const parts = splitOutsideQuotes(paramsRaw, ';').filter(Boolean)
  const types = []
  for (const part of parts) {
    const eq = indexOutsideQuotes(part, '=')
    if (eq === -1) {
      // bare token, e.g. ";CELL" or ";PREF" (vCard 2.1 style type)
      types.push(part.trim().toLowerCase())
      continue
    }
    const key = part.slice(0, eq).trim().toUpperCase()
    const val = unquoteParamValue(part.slice(eq + 1))
    if (key === 'TYPE') {
      types.push(...splitOutsideQuotes(val, ',').map((v) => v.trim().toLowerCase()).filter(Boolean))
    } else if (key === 'PREF') {
      // vCard 4.0 writes preference as a separate PREF=1 parameter while 3.0
      // uses TYPE=PREF. Normalizing it into the type list keeps it across a
      // version round trip; PREF=0 means "no preference" and is ignored.
      if (val.trim() && val.trim() !== '0') types.push('pref')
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
  return String(value ?? '').replace(/\\(.)/g, (_, ch) => {
    if (ch === 'n' || ch === 'N') return '\n'
    return ch // covers \\ -> \ , \, -> , , \; -> ; , and anything else defensively
  })
}

/** Decode one property value: vCard escapes first, then quoted-printable. */
function decodeValue(value, params) {
  const text = unescapeValue(value)
  if (params?.encoding !== 'quoted-printable') return text
  const bytes = []
  const encoder = new TextEncoder()
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '=' && i + 2 < text.length) {
      const hex = text.slice(i + 1, i + 3)
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16))
        i += 2
        continue
      }
    }
    for (const byte of encoder.encode(text[i])) bytes.push(byte)
  }
  try {
    return new TextDecoder(params.charset || 'utf-8', { fatal: false }).decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes))
  }
}

/** Split on an unescaped separator only — "a\;b;c" splits into ["a;b", "c"],
 * not three parts. Used for N/ADR/ORG's semicolon-separated components. */
function splitEscaped(value, separator) {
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

function splitAdr(value, params) {
  // POBox;Ext;Street;City;Region;PostalCode;Country
  const rawParts = splitEscaped(value, ';')
  const parts = rawParts.map((part) => decodeValue(part, params))
  while (parts.length < 7) parts.push('')
  return {
    parts,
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
  return item
}

/** Parse one contact block (array of unfolded lines + raw source text). */
function parseContactBlock(lines, rawText) {
  let sourceVersion = null
  const tel = []
  const email = []
  const adr = []
  const url = []
  const custom = []
  const unknownLines = []
  const groupItems = new Map() // itemN group prefix -> the modeled item created for it
  const pendingLabels = [] // itemN.X-ABLabel lines, resolved once every item exists

  let fn = ''
  let nParts = ['']
  let nRawLine = ''
  let org = ''
  let orgRawLine = ''
  let title = ''
  let note = ''
  let nickname = ''

  for (const line of lines) {
    // A malformed structural marker is not card data: re-emitting it verbatim
    // would inject an extra BEGIN/END:VCARD boundary into the export.
    const propertyName = getPropertyName(line)
    if (propertyName === 'BEGIN' || propertyName === 'END') continue
    if (/^VERSION:/i.test(line)) {
      sourceVersion = line.split(':')[1]?.trim() || sourceVersion
      continue
    }
    const parsed = parseLine(line)
    if (!parsed) {
      unknownLines.push(line) // malformed/colon-less line — keep verbatim rather than dropping it
      continue
    }
    const keyLower = parsed.key.toLowerCase()

    if (keyLower === 'x-ablabel' && parsed.group) {
      pendingLabels.push(parsed)
      continue
    }

    if (keyLower === 'fn') {
      fn = decodeValue(parsed.value, parsed.params)
      continue
    }
    if (keyLower === 'n') {
      nParts = splitEscaped(parsed.value, ';').map((part) => decodeValue(part, parsed.params))
      if (nParts.length > 5) nRawLine = line
      continue
    }
    if (keyLower === 'org') {
      const parts = splitEscaped(parsed.value, ';').map((part) => decodeValue(part, parsed.params))
      org = parts.filter(Boolean).join('; ')
      if (parts.length > 1) orgRawLine = line
      continue
    }
    if (keyLower === 'title') {
      title = decodeValue(parsed.value, parsed.params)
      continue
    }
    if (keyLower === 'note') {
      note = decodeValue(parsed.value, parsed.params)
      continue
    }
    if (keyLower === 'nickname') {
      nickname = decodeValue(parsed.value, parsed.params)
      continue
    }

    let modeledItem = null
    if (keyLower === 'tel') {
      modeledItem = { id: newId('tel'), value: decodeValue(parsed.value.trim(), parsed.params), type: parsed.params.type }
      tel.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'email') {
      modeledItem = { id: newId('email'), value: decodeValue(parsed.value.trim(), parsed.params), type: parsed.params.type }
      email.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'url') {
      modeledItem = { id: newId('url'), value: decodeValue(parsed.value.trim(), parsed.params), type: parsed.params.type }
      url.push(addExtras(modeledItem, parsed.params))
    } else if (keyLower === 'adr') {
      const split = splitAdr(parsed.value, parsed.params)
      modeledItem = { id: newId('adr'), type: parsed.params.type, ...split.adr, display: adrToDisplay(split.adr) }
      if (split.overflow) modeledItem.rawLine = line
      adr.push(addExtras(modeledItem, parsed.params))
    } else if (parsed.key.toUpperCase().startsWith('X-')) {
      const item = { id: newId('x'), key: parsed.key, group: parsed.group, value: decodeValue(parsed.value.trim(), parsed.params) }
      custom.push(addExtras(item, parsed.params))
    } else if (!SIMPLE_MODELED_KEYS.has(keyLower)) {
      unknownLines.push(line)
    }
    if (modeledItem && parsed.group) groupItems.set(parsed.group, modeledItem)
  }

  // Apple-style labels: item1.TEL is followed by item1.X-ABLabel:Mobile. The
  // label belongs to that property, not to the custom-field list. A label with
  // no modeled target (e.g. item5.X-ABDATE) stays a custom field so its group
  // link survives export.
  for (const label of pendingLabels) {
    const value = decodeValue(label.value.trim(), label.params)
    const target = value ? groupItems.get(label.group) : null
    if (target) target.label = value
    else custom.push({ id: newId('x'), key: label.key, group: label.group, value })
  }

  const fnSynthesized = !fn
  if (fnSynthesized) {
    // fallback: derive from N, or first email/tel, so a row is never blank
    fn = [nParts[1], nParts[0]].filter(Boolean).join(' ') || email[0]?.value || tel[0]?.value || '(no name)'
  }

  return {
    id: newId('c'),
    sourceVersion: sourceVersion || 'unknown',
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
    note,
    tel,
    email,
    adr,
    url,
    custom,
    unknownLines,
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
  const text = String(line ?? '')
  const colon = text.indexOf(':')
  if (colon === -1) return null
  const left = text.slice(0, colon)
  const semi = left.indexOf(';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const dot = /^[A-Za-z0-9-]+\./.exec(namePart)
  const group = dot ? dot[0].slice(0, -1) : ''
  const name = (dot ? namePart.slice(dot[0].length) : namePart).trim().toUpperCase()
  return { group, name, value: unescapeValue(text.slice(colon + 1).trim()) }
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
function splitRawProperty(line) {
  const text = String(line ?? '')
  const colon = indexOutsideQuotes(text, ':')
  if (colon === -1) return null
  const left = text.slice(0, colon)
  const semi = indexOutsideQuotes(left, ';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const paramsRaw = semi === -1 ? '' : left.slice(semi + 1)
  return { namePart, paramsRaw, value: text.slice(colon + 1) }
}

/** Parameters of a raw line as [{ name, value }]. Names are uppercase; a bare
 * vCard 2.1 token such as ";CELL" has an empty value. Order is preserved. */
export function parsePropertyParameters(line) {
  const parts = splitRawProperty(line)
  if (!parts || !parts.paramsRaw) return []
  const out = []
  for (const part of splitOutsideQuotes(parts.paramsRaw, ';')) {
    if (!part) continue
    const eq = indexOutsideQuotes(part, '=')
    if (eq === -1) out.push({ name: part.trim().toUpperCase(), value: '' })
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
  const colon = line.indexOf(':')
  return splitEscaped(line.slice(colon + 1), ',').map(unescapeValue)
}

/** True when a raw line is a BDAY property, optionally grouped and/or with
 * parameters. The name is matched case-insensitively. */
export function isBirthdayLine(line) {
  return getPropertyName(line) === 'BDAY'
}

/** The raw value of a BDAY line, or '' for a line that isn't BDAY. */
export function parseBirthdayLine(line) {
  if (!isBirthdayLine(line)) return ''
  const colon = line.indexOf(':')
  return line.slice(colon + 1).trim()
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
  return {
    value: parsed.value.trim(),
    encoding: parsed.params.encoding,
    type: parsed.params.type,
    valueType: parsed.params.valueType,
  }
}

/** Parse a full .vcf file's text into { contacts, warnings }. */
export function parseVCardFile(text) {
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

  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      // A nested BEGIN closes the previous unterminated block instead of
      // discarding it.
      if (current && !overflow) blocks.push({ lines: current, raw: currentRaw.join('\n') })
      current = []
      currentRaw = [line]
      overflow = false
    } else if (/^END:VCARD$/i.test(line.trim())) {
      if (current) {
        if (overflow) {
          warnings.push(
            `A card with more than ${MAX_PROPERTIES_PER_CARD} properties was skipped.`
          )
        } else {
          currentRaw.push(line)
          blocks.push({ lines: current, raw: currentRaw.join('\n') })
        }
      }
      current = null
      overflow = false
    } else if (current) {
      if (!overflow) {
        current.push(line)
        currentRaw.push(line)
        if (current.length > MAX_PROPERTIES_PER_CARD) overflow = true
      }
    }
  }
  if (current) {
    if (overflow) {
      warnings.push(`A card with more than ${MAX_PROPERTIES_PER_CARD} properties was skipped.`)
    } else {
      blocks.push({ lines: current, raw: currentRaw.join('\n') })
    }
  }

  const contacts = blocks.map((b) => parseContactBlock(b.lines, b.raw))
  const versionsSeen = new Set(contacts.map((c) => c.sourceVersion))
  if (versionsSeen.has('2.1')) {
    warnings.push('Source file contains vCard 2.1 entries — some fields may have parsed lossily.')
  }
  if (contacts.length === 0 && warnings.length === 0) {
    warnings.push('No BEGIN:VCARD / END:VCARD blocks were found in this file.')
  }

  return { contacts, warnings, versionsSeen: [...versionsSeen] }
}
