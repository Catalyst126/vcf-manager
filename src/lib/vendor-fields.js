// vendor-fields.js
// Pure vendor-specific field logic. Only vCard names that start with X- are
// vendor fields; standard properties are never listed or removed. Raw line
// recognition and prefix stripping live in the parser, and every structure
// keyed by file content is a Map (never a plain object), so a property named
// __proto__ cannot pollute anything.

import { parsePropertyLine, stripPropertyGroup } from './vcard-parser.js'

export const UNKNOWN_VENDOR = 'Unknown (vendor not recognized)'
export const GROUP_PREFIX_ENTRY = 'Property-group prefixes (item1.)'

/** Prefixes we are confident about. Longest/most specific first. */
export const VENDOR_PREFIXES = [
  {
    vendor: 'Apple',
    prefixes: [
      'X-AB',
      'X-APPLE-',
      'X-ADDRESSBOOKSERVER-',
      'X-PHONETIC-',
      'X-SOCIALPROFILE',
      'X-AIM',
      'X-MSN',
      'X-SKYPE',
      'X-ICQ',
      'X-JABBER',
      'X-YAHOO',
      'X-GOOGLE-TALK',
      'X-QQ',
      'X-WECHAT',
    ],
  },
  { vendor: 'Android', prefixes: ['X-ANDROID-', 'X-PHONETIC-'] },
  { vendor: 'Microsoft', prefixes: ['X-MS-'] },
  { vendor: 'Evolution', prefixes: ['X-EVOLUTION-'] },
  { vendor: 'KDE', prefixes: ['X-KADDRESSBOOK-'] },
  { vendor: 'Mozilla', prefixes: ['X-MOZILLA-'] },
  { vendor: 'WhatsApp', prefixes: ['X-WA-'] },
]

// Prefixes used by more than one vendor. `detectVendor` names the first
// (Apple), while the scanner lists the field under every vendor that uses it.
const SHARED_VENDORS = new Map([['X-PHONETIC-', ['Apple', 'Android']]])

const MODEL_LISTS = ['tel', 'email', 'url', 'adr']
const MAX_SAMPLES = 3
const MAX_SAMPLE_LENGTH = 120
const GROUP_PATTERN = /^[A-Za-z0-9-]+$/

/** Remove a property-group prefix and parameters, then compare without case. */
export function normalizeVendorPropertyName(value) {
  let text = String(value ?? '').trim()
  const semi = text.indexOf(';')
  if (semi !== -1) text = text.slice(0, semi)
  text = text.replace(/^[A-Za-z0-9-]+\./, '')
  return text.trim().toUpperCase()
}

/** Vendor for one normalized X- property name, or '' for a non-vendor name. */
export function detectVendor(propertyName) {
  const name = normalizeVendorPropertyName(propertyName)
  if (!name.startsWith('X-')) return ''
  for (const entry of VENDOR_PREFIXES) {
    for (const prefix of entry.prefixes) {
      if (name.startsWith(prefix)) return entry.vendor
    }
  }
  return UNKNOWN_VENDOR
}

function validGroup(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return GROUP_PATTERN.test(text) ? text : ''
}

function truncatedSample(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > MAX_SAMPLE_LENGTH ? `${text.slice(0, MAX_SAMPLE_LENGTH)}…` : text
}

/** Every vendor field line on one contact, including labels attached to
 * modeled phone/email/URL/address items. A line present in both custom and
 * unknownLines is only reported once. */
function vendorsFor(property) {
  for (const [prefix, vendors] of SHARED_VENDORS) {
    if (property.startsWith(prefix)) return vendors
  }
  return [detectVendor(property)]
}

function contactFields(contact) {
  const fields = []
  if (!contact || typeof contact !== 'object') return fields

  const signatures = new Set()
  const custom = Array.isArray(contact.custom) ? contact.custom : []
  for (let index = 0; index < custom.length; index++) {
    const item = custom[index]
    if (!item || typeof item !== 'object') continue
    const property = normalizeVendorPropertyName(item.key)
    if (!property.startsWith('X-')) continue
    for (const vendor of vendorsFor(property)) {
      fields.push({ vendor, property, value: item.value, kind: 'custom', index })
    }
    signatures.add(`${validGroup(item.group)}\u0000${property}\u0000${String(item.value ?? '')}`)
  }

  const lines = Array.isArray(contact.unknownLines) ? contact.unknownLines : []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (typeof line !== 'string') continue
    const parsed = parsePropertyLine(line)
    if (!parsed || !parsed.name.startsWith('X-')) continue
    if (signatures.has(`${parsed.group}\u0000${parsed.name}\u0000${parsed.value}`)) continue
    for (const vendor of vendorsFor(parsed.name)) {
      fields.push({
        vendor,
        property: parsed.name,
        value: parsed.value,
        kind: 'unknown',
        index,
      })
    }
  }

  for (const listName of MODEL_LISTS) {
    const items = Array.isArray(contact[listName]) ? contact[listName] : []
    for (const item of items) {
      if (!item || typeof item !== 'object' || !item.label) continue
      fields.push({
        vendor: 'Apple',
        property: 'X-ABLABEL',
        value: item.label,
        kind: 'label',
        list: listName,
      })
    }
  }

  return fields
}

function contactGroupNames(contact) {
  const groups = []
  if (!contact || typeof contact !== 'object') return groups
  for (const item of Array.isArray(contact.custom) ? contact.custom : []) {
    const group = validGroup(item?.group)
    if (group) groups.push(group)
  }
  for (const line of Array.isArray(contact.unknownLines) ? contact.unknownLines : []) {
    if (typeof line !== 'string') continue
    const parsed = parsePropertyLine(line)
    const group = validGroup(parsed?.group)
    if (group) groups.push(group)
  }
  return groups
}

function addScanField(found, vendor, property, value, contactIndex) {
  let props = found.get(vendor)
  if (!props) {
    props = new Map()
    found.set(vendor, props)
  }
  let entry = props.get(property)
  if (!entry) {
    entry = { lines: 0, contacts: new Set(), samples: [], sampleSet: new Set() }
    props.set(property, entry)
  }
  entry.lines++
  entry.contacts.add(contactIndex)
  const sample = truncatedSample(value)
  if (entry.samples.length < MAX_SAMPLES && !entry.sampleSet.has(sample)) {
    entry.sampleSet.add(sample)
    entry.samples.push(sample)
  }
}

function finalizeEntry(entry) {
  return { lines: entry.lines, contacts: entry.contacts.size, samples: entry.samples }
}

function finalizeVendor(props) {
  const out = new Map()
  for (const [property, entry] of props) out.set(property, finalizeEntry(entry))
  return out
}

/** Map vendor -> Map property -> { lines, contacts, samples }. Unknown fields
 * go to UNKNOWN_VENDOR. Property-group prefixes get one synthetic entry there
 * too; they are not removable X- fields. */
export function scanVendorFields(contacts) {
  const found = new Map()
  const list = Array.isArray(contacts) ? contacts : []

  for (let index = 0; index < list.length; index++) {
    const contact = list[index]
    for (const field of contactFields(contact)) {
      addScanField(found, field.vendor, field.property, field.value, index)
    }
    for (const group of contactGroupNames(contact)) {
      addScanField(found, UNKNOWN_VENDOR, GROUP_PREFIX_ENTRY, `${group}.`, index)
    }
  }

  const out = new Map()
  for (const { vendor } of VENDOR_PREFIXES) {
    const props = found.get(vendor)
    if (props) out.set(vendor, finalizeVendor(props))
  }
  const unknown = found.get(UNKNOWN_VENDOR)
  if (unknown) {
    const groupEntry = unknown.get(GROUP_PREFIX_ENTRY)
    unknown.delete(GROUP_PREFIX_ENTRY)
    const finalized = finalizeVendor(unknown)
    if (groupEntry) finalized.set(GROUP_PREFIX_ENTRY, finalizeEntry(groupEntry))
    out.set(UNKNOWN_VENDOR, finalized)
  }
  return out
}

/** The selection keys ("vendor|property") for one vendor's X- fields. */
export function vendorSelectionKeys(scan, vendor) {
  const props = scan instanceof Map ? scan.get(vendor) : null
  if (!props) return []
  const keys = []
  for (const property of props.keys()) {
    if (!property.startsWith('X-')) continue
    if (detectVendor(property) !== vendor) continue
    keys.push(`${vendor}|${property}`)
  }
  return keys
}

function normalizeSelection(selection) {
  const out = new Map()
  const list = selection instanceof Set ? [...selection] : Array.isArray(selection) ? selection : []
  for (const raw of list) {
    const text = String(raw ?? '')
    const bar = text.indexOf('|')
    if (bar === -1) continue
    const vendor = text.slice(0, bar)
    const property = normalizeVendorPropertyName(text.slice(bar + 1))
    if (!property.startsWith('X-')) continue
    if (detectVendor(property) !== vendor) continue
    let props = out.get(vendor)
    if (!props) {
      props = new Set()
      out.set(vendor, props)
    }
    props.add(property)
  }
  return out
}

function fieldSelected(field, selected) {
  const props = selected.get(field.vendor)
  return !!props && props.has(field.property)
}

/** How many lines and distinct contacts the current selection would remove. */
export function summarizeVendorSelection(contacts, selection) {
  const selected = normalizeSelection(selection)
  if (selected.size === 0) return { lines: 0, contacts: 0 }
  const touched = new Set()
  let lines = 0
  const list = Array.isArray(contacts) ? contacts : []
  for (let index = 0; index < list.length; index++) {
    for (const field of contactFields(list[index])) {
      if (fieldSelected(field, selected)) {
        lines++
        touched.add(index)
      }
    }
  }
  return { lines, contacts: touched.size }
}

/** Remove only the selected X- fields, clearing X-ABLabel values from modeled
 * items too. Unchanged contacts keep their exact object reference. */
export function removeVendorFields(contacts, selection) {
  const list = Array.isArray(contacts) ? contacts : []
  const selected = normalizeSelection(selection)
  if (selected.size === 0) return list
  const labelsSelected = selected.get('Apple')?.has('X-ABLABEL') === true

  return list.map((contact) => {
    if (!contact || typeof contact !== 'object') return contact
    let next = contact
    let changed = false

    const custom = Array.isArray(contact.custom) ? contact.custom : []
    const keptCustom = custom.filter((item) => {
      const property = normalizeVendorPropertyName(item?.key)
      if (!property.startsWith('X-')) return true
      const props = selected.get(detectVendor(property))
      if (!props?.has(property)) return true
      changed = true
      return false
    })
    if (keptCustom.length !== custom.length) next = { ...next, custom: keptCustom }

    const lines = Array.isArray(contact.unknownLines) ? contact.unknownLines : []
    const keptLines = lines.filter((line) => {
      if (typeof line !== 'string') return true
      const parsed = parsePropertyLine(line)
      if (!parsed || !parsed.name.startsWith('X-')) return true
      const props = selected.get(detectVendor(parsed.name))
      if (!props?.has(parsed.name)) return true
      changed = true
      return false
    })
    if (keptLines.length !== lines.length) next = { ...next, unknownLines: keptLines }

    if (labelsSelected) {
      for (const listName of MODEL_LISTS) {
        const items = Array.isArray(next[listName]) ? next[listName] : []
        if (!items.some((item) => item?.label)) continue
        next = {
          ...next,
          [listName]: items.map((item) => {
            if (!item?.label) return item
            changed = true
            const copy = { ...item }
            delete copy.label
            return copy
          }),
        }
      }
    }

    return changed ? next : contact
  })
}

/** Strip a group prefix that is used by exactly one line on its card. The
 * line itself always stays; only the "itemN." part is removed. */
export function removeUnusedGroupPrefixes(contacts) {
  const list = Array.isArray(contacts) ? contacts : []
  return list.map((contact) => {
    if (!contact || typeof contact !== 'object') return contact

    const counts = new Map()
    const bump = (group) => {
      const key = group.toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const custom = Array.isArray(contact.custom) ? contact.custom : []
    for (const item of custom) {
      const group = validGroup(item?.group)
      if (group) bump(group)
    }
    const lines = Array.isArray(contact.unknownLines) ? contact.unknownLines : []
    for (const line of lines) {
      if (typeof line !== 'string') continue
      const group = validGroup(parsePropertyLine(line)?.group)
      if (group) bump(group)
    }
    if (counts.size === 0) return contact

    const unused = new Set()
    for (const [group, count] of counts) if (count === 1) unused.add(group)
    if (unused.size === 0) return contact

    let next = contact
    let changed = false
    const keptCustom = custom.map((item) => {
      const group = validGroup(item?.group)
      if (!group || !unused.has(group.toLowerCase())) return item
      changed = true
      const copy = { ...item }
      copy.group = ''
      return copy
    })
    if (changed) next = { ...next, custom: keptCustom }

    let lineChanged = false
    const keptLines = lines.map((line) => {
      if (typeof line !== 'string') return line
      const group = validGroup(parsePropertyLine(line)?.group)
      if (!group || !unused.has(group.toLowerCase())) return line
      lineChanged = true
      return stripPropertyGroup(line)
    })
    if (lineChanged) next = { ...next, unknownLines: keptLines }

    return changed || lineChanged ? next : contact
  })
}
