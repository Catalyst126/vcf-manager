// vcard-parser.js
// Wrapper that normalizes vCard 2.1 / 3.0 / 4.0 source files into one internal
// contact model. Uses cozy-vcard for the well-behaved simple fields (FN, N,
// ORG, TITLE, NOTE), but does NOT rely on it for TEL / EMAIL / ADR / URL or
// X- custom fields: testing showed cozy-vcard silently drops any TEL/EMAIL
// line that has no TYPE parameter (e.g. plain "TEL:555-1234"), and it drops
// all X- lines outright. Since this project's hard rule is "never silently
// drop a field," those four groups are parsed here directly from the raw,
// unfolded lines instead.

import VCardParser from 'cozy-vcard'
import { newId } from './id.js'

/** Unfold RFC 2425/6350 line continuations (a line starting with a single
 * space or tab is a continuation of the previous line) and normalize
 * line endings. */
function unfoldLines(text) {
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const lines = []
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && lines.length > 0) {
      lines[lines.length - 1] += line.slice(1)
    } else if (line.trim() !== '') {
      lines.push(line)
    }
  }
  return lines
}

function parseParams(paramsRaw) {
  // paramsRaw looks like ";TYPE=CELL,PREF" or ";CELL;PREF" (2.1 style) or
  // ";TYPE=cell" (4.0 lowercase). Returns { type, encoding, charset, valueType }.
  const out = { type: '', encoding: '', charset: '', valueType: '' }
  if (!paramsRaw) return out
  const parts = paramsRaw.split(';').filter(Boolean)
  const types = []
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq === -1) {
      // bare token, e.g. ";CELL" or ";PREF" (vCard 2.1 style type)
      types.push(part.toLowerCase())
      continue
    }
    const key = part.slice(0, eq).toUpperCase()
    const val = part.slice(eq + 1)
    if (key === 'TYPE') {
      types.push(...val.split(',').map((v) => v.toLowerCase()))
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
    }
  }
  out.type = types.join(', ')
  return out
}

/** Parse a single "KEY[;params]:value" line into { key, group, params, value }.
 * A property-group prefix (item1.TEL) is split off the name: the group carries
 * no data on its own, but it is what links a property to its X-ABLabel line. */
function parseLine(line) {
  const idx = line.indexOf(':')
  if (idx === -1) return null
  const left = line.slice(0, idx)
  const value = line.slice(idx + 1)
  const semi = left.indexOf(';')
  const namePart = semi === -1 ? left : left.slice(0, semi)
  const paramsRaw = semi === -1 ? '' : left.slice(semi)
  const dot = namePart.indexOf('.')
  const group = dot === -1 ? '' : namePart.slice(0, dot).trim()
  const key = (dot === -1 ? namePart : namePart.slice(dot + 1)).trim()
  return { key, group, params: parseParams(paramsRaw), value }
}

/** Reverse of the writer's escapeValue: \\ \, \; \n -> their literal chars.
 * Needed for every field this file parses by hand (tel/email/url/adr/custom)
 * — the simple fields handed to cozy-vcard (fn/n/org/title/note/nickname)
 * already come back unescaped from that library. */
function unescapeValue(value) {
  return String(value ?? '').replace(/\\(.)/g, (_, ch) => {
    if (ch === 'n' || ch === 'N') return '\n'
    return ch // covers \\ -> \ , \, -> , , \; -> ; , and anything else defensively
  })
}

/** Split on an unescaped separator only — "a\;b;c" splits into ["a;b", "c"],
 * not three parts. Used for ADR's 7 semicolon-separated components, since a
 * naive value.split(';') would also break on an escaped ';' inside one of
 * them (a street address, say). */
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

function splitAdr(value) {
  // POBox;Ext;Street;City;Region;PostalCode;Country
  const parts = splitEscaped(value, ';').map(unescapeValue)
  while (parts.length < 7) parts.push('')
  return {
    poBox: parts[0] || '',
    ext: parts[1] || '',
    street: parts[2] || '',
    city: parts[3] || '',
    region: parts[4] || '',
    postalCode: parts[5] || '',
    country: parts[6] || '',
  }
}

export function adrToDisplay(adr) {
  return [adr.street, adr.city, [adr.region, adr.postalCode].filter(Boolean).join(' '), adr.country]
    .filter(Boolean)
    .join(', ')
}


// Fields handed off to cozy-vcard below — recognized here only so their
// lines aren't ALSO captured as "unknown" (which would duplicate them on
// export). Everything else that isn't tel/email/url/adr/X- is preserved
// verbatim in unknownLines rather than silently dropped: PHOTO, BDAY,
// CATEGORIES, REV, UID, and anything else a real-world export might contain.
const SIMPLE_MODELED_KEYS = new Set(['fn', 'n', 'org', 'title', 'note', 'nickname'])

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

  for (const line of lines) {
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

    let modeledItem = null
    if (keyLower === 'tel') {
      modeledItem = { id: newId('tel'), value: unescapeValue(parsed.value.trim()), type: parsed.params.type }
      tel.push(modeledItem)
    } else if (keyLower === 'email') {
      modeledItem = { id: newId('email'), value: unescapeValue(parsed.value.trim()), type: parsed.params.type }
      email.push(modeledItem)
    } else if (keyLower === 'url') {
      modeledItem = { id: newId('url'), value: unescapeValue(parsed.value.trim()), type: parsed.params.type }
      url.push(modeledItem)
    } else if (keyLower === 'adr') {
      const parts = splitAdr(parsed.value)
      modeledItem = { id: newId('adr'), type: parsed.params.type, ...parts, display: adrToDisplay(parts) }
      adr.push(modeledItem)
    } else if (parsed.key.toUpperCase().startsWith('X-')) {
      custom.push({ id: newId('x'), key: parsed.key, group: parsed.group, value: unescapeValue(parsed.value.trim()) })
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
    const value = unescapeValue(label.value.trim())
    const target = value ? groupItems.get(label.group) : null
    if (target) target.label = value
    else custom.push({ id: newId('x'), key: label.key, group: label.group, value })
  }

  // Well-behaved simple fields: let cozy-vcard handle these (it copes with
  // quoted-printable/charset decoding and vendor quirks for this subset).
  let fn = '', n = '', org = '', title = '', note = '', nickname = ''
  try {
    const parser = new VCardParser(rawText)
    const c = parser.contacts[0]
    if (c) {
      fn = c.fn || ''
      n = c.n || ''
      org = c.org || ''
      title = c.title || ''
      note = c.note || ''
      nickname = c.nickname || ''
    }
  } catch {
    // fall through with blanks; raw fields below still cover TEL/EMAIL/etc.
  }
  if (!fn) {
    // fallback: derive from N, or first email/tel, so a row is never blank
    const nameParts = n.split(';')
    fn = [nameParts[1], nameParts[0]].filter(Boolean).join(' ') || email[0]?.value || tel[0]?.value || '(no name)'
  }

  const nParts = n.split(';')

  return {
    id: newId('c'),
    sourceVersion: sourceVersion || 'unknown',
    fn,
    n: { family: nParts[0] || '', given: nParts[1] || '', additional: nParts[2] || '', prefix: nParts[3] || '', suffix: nParts[4] || '' },
    org,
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
  const colon = text.indexOf(':')
  if (colon === -1) return null
  const left = text.slice(0, colon)
  const semi = left.indexOf(';')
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
  for (const part of parts.paramsRaw.split(';')) {
    if (!part) continue
    const eq = part.indexOf('=')
    if (eq === -1) out.push({ name: part.trim().toUpperCase(), value: '' })
    else out.push({ name: part.slice(0, eq).trim().toUpperCase(), value: part.slice(eq + 1).trim() })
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
  for (const part of parts.paramsRaw.split(';')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const key = (eq === -1 ? part : part.slice(0, eq)).trim().toUpperCase()
    if (key !== target) kept.push(part)
  }
  const head = parts.namePart + (kept.length ? `;${kept.join(';')}` : '')
  return `${head}:${parts.value}`
}

/** Replace the value of a raw line, keeping its name, group and parameters. */
export function setPropertyValue(line, value) {
  const text = String(line ?? '')
  const colon = text.indexOf(':')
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
  const lines = unfoldLines(text)
  const blocks = []
  let current = null
  let currentRaw = []

  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      current = []
      currentRaw = [line]
    } else if (/^END:VCARD$/i.test(line.trim())) {
      if (current) {
        currentRaw.push(line)
        blocks.push({ lines: current, raw: currentRaw.join('\n') })
      }
      current = null
    } else if (current) {
      current.push(line)
      currentRaw.push(line)
    }
  }

  const contacts = blocks.map((b) => parseContactBlock(b.lines, b.raw))
  const versionsSeen = new Set(contacts.map((c) => c.sourceVersion))
  const warnings = []
  if (versionsSeen.has('2.1')) {
    warnings.push('Source file contains vCard 2.1 entries — some fields may have parsed lossily.')
  }
  if (contacts.length === 0) {
    warnings.push('No BEGIN:VCARD / END:VCARD blocks were found in this file.')
  }

  return { contacts, warnings, versionsSeen: [...versionsSeen] }
}
