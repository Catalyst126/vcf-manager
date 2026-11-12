// vcard-writer.js
// Thin serializer: internal contact model -> vCard 3.0 text. This is the
// only place in the app that writes vCard syntax, and it always forces
// VERSION:3.0 and 3.0-style parameters (TEL;TYPE=CELL:, not the bare
// TEL;CELL: of 2.1 or lowercase TEL;type=cell of 4.0) for every field the
// app models directly.
//
// Anything the app doesn't model as a first-class field — PHOTO, BDAY,
// CATEGORIES, REV, UID, or any other property a real-world export happens
// to contain — was captured verbatim as an "unknown line" at parse time
// (see vcard-parser.js) and is passed through here unchanged, so exporting
// never silently drops data. That passthrough text keeps whatever
// parameter syntax it arrived with rather than being re-normalized to
// strict 3.0 — doing that properly would mean understanding every possible
// vCard property, which is well beyond a "thin" serializer. A contact
// whose original file was vCard 2.1 already carries that caveat: it's the
// same "may have parsed lossily" warning shown when the file was opened.

const CRLF = '\r\n'
const FOLD_WIDTH = 75 // vCard folding limit; treated as a character count,
// not exact octets, so folding never splits a multi-byte character.

function escapeValue(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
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

function formatType(typeStr) {
  const tokens = String(typeStr ?? '')
    .split(/[,;]/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean)
  return tokens.join(',')
}

function foldLine(line) {
  if (line.length <= FOLD_WIDTH) return line
  const chunks = [line.slice(0, FOLD_WIDTH)]
  let rest = line.slice(FOLD_WIDTH)
  while (rest.length > 0) {
    chunks.push(' ' + rest.slice(0, FOLD_WIDTH - 1))
    rest = rest.slice(FOLD_WIDTH - 1)
  }
  return chunks.join(CRLF)
}

function propertyLine(key, params, value, group) {
  const name = group ? `${group}.${key}` : key
  return foldLine(`${name}${params ? `;${params}` : ''}:${value}`)
}

function serializeContact(contact) {
  const out = ['BEGIN:VCARD', 'VERSION:3.0']

  // Group prefixes are syntax glue, not data: each labeled field gets a fresh
  // itemN in this card, so two merged cards that both used item1 cannot
  // cross-wire their X-ABLabel lines.
  let groupSeq = 0
  const nextGroup = () => `item${++groupSeq}`
  const customGroups = new Map()

  function pushField(key, params, value, label) {
    const group = label ? nextGroup() : ''
    out.push(propertyLine(key, params, value, group))
    if (label) out.push(propertyLine('X-ABLabel', null, escapeValue(label), group))
  }

  out.push(propertyLine('FN', null, escapeValue(contact.fn)))
  out.push(
    propertyLine(
      'N',
      null,
      joinComponents([contact.n.family, contact.n.given, contact.n.additional, contact.n.prefix, contact.n.suffix])
    )
  )
  if (contact.nickname) out.push(propertyLine('NICKNAME', null, escapeValue(contact.nickname)))
  if (contact.org) out.push(propertyLine('ORG', null, escapeValue(contact.org)))
  if (contact.title) out.push(propertyLine('TITLE', null, escapeValue(contact.title)))

  for (const t of contact.tel) {
    const type = formatType(t.type)
    pushField('TEL', type && `TYPE=${type}`, escapeValue(t.value), t.label)
  }
  for (const e of contact.email) {
    const type = formatType(e.type)
    pushField('EMAIL', type && `TYPE=${type}`, escapeValue(e.value), e.label)
  }
  for (const a of contact.adr) {
    const type = formatType(a.type)
    const value = joinComponents([a.poBox, a.ext, a.street, a.city, a.region, a.postalCode, a.country])
    pushField('ADR', type && `TYPE=${type}`, value, a.label)
  }
  for (const u of contact.url) {
    const type = formatType(u.type)
    pushField('URL', type && `TYPE=${type}`, escapeValue(u.value), u.label)
  }
  if (contact.note) out.push(propertyLine('NOTE', null, escapeValue(contact.note)))

  for (const x of contact.custom) {
    let group = ''
    if (x.group) {
      if (!customGroups.has(x.group)) customGroups.set(x.group, nextGroup())
      group = customGroups.get(x.group)
    }
    out.push(propertyLine(x.key, null, escapeValue(x.value), group))
  }

  for (const rawLine of contact.unknownLines ?? []) {
    out.push(foldLine(rawLine))
  }

  out.push('END:VCARD')
  return out.join(CRLF)
}

/** Serialize a list of internal contact objects into one vCard 3.0 file's
 * text (CRLF line endings, as the spec requires; a trailing CRLF after the
 * last END:VCARD). */
export function serializeVCardFile(contacts) {
  if (contacts.length === 0) return ''
  return contacts.map(serializeContact).join(CRLF) + CRLF
}
