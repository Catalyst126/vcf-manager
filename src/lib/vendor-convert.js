// vendor-convert.js
// Pure conversion of Apple vendor fields into standard vCard fields. Nothing
// here touches raw vCard text: modeled TEL/EMAIL/URL/ADR items are changed in
// place on a copy, and the parser/writer helpers handle the raw BDAY and
// ANNIVERSARY syntax. Every structure keyed by file content is a Map or a Set,
// so a group or property named __proto__ is ordinary data.
//
// Rules are deliberately conservative: only mappings that are certain are
// applied, everything else is reported and left unchanged.

import {
  getPropertyName,
  parseBirthdayLine,
  parsePropertyLine,
  parsePropertyParameters,
  removePropertyParameter,
  setPropertyValue,
} from './vcard-parser.js'
import { getBirthday, isValidBirthdayValue } from './media-fields.js'
import { formatAnniversaryLine } from './vcard-writer.js'
import { GROUP_PREFIX_ENTRY, normalizeVendorPropertyName, scanVendorFields } from './vendor-fields.js'

export const VENDOR_CONVERSION_RULES = [
  {
    id: 'labels',
    title: 'Custom labels',
    description:
      'Turn Apple X-ABLabel values on phone, email, URL and address fields into standard TYPE values.',
    needs40: false,
  },
  {
    id: 'birthday-year',
    title: 'Birthday without a year',
    description:
      'Turn a birthday with the Apple 1604 placeholder year into a birthday without a year.',
    needs40: false,
  },
  {
    id: 'anniversary',
    title: 'Anniversary date',
    description: 'Turn an Apple Anniversary date into the standard ANNIVERSARY field.',
    needs40: true,
  },
]

const RULE_IDS = new Set(VENDOR_CONVERSION_RULES.map((rule) => rule.id))
const MODEL_LISTS = ['tel', 'email', 'url', 'adr']
const OMIT_YEAR_PARAMETER = 'X-APPLE-OMIT-YEAR'
const OMIT_YEAR_VALUE = '1604'
const ANNIVERSARY_LABEL = 'anniversary'
const MAX_PREVIEW_ROWS = 100
const MAX_LABEL_LENGTH = 40
const MAX_EXAMPLES = 3

const SKIP_EMPTY_LABEL = 'label is empty after cleanup'
const SKIP_NO_EQUIVALENT = 'built-in label has no standard equivalent'
const SKIP_TYPE_SET = 'TYPE already set'
const SKIP_NO_FORM = 'no accepted form'
const SKIP_TARGET_SET = 'target already set'
const SKIP_NEEDS40 = 'needs vCard 4.0'
const SKIP_MULTIPLE = 'more than one anniversary date'
const SKIP_BDAY_CONFLICT = 'another BDAY is already set'

function emptyCounts() {
  return { labels: 0, 'birthday-year': 0, anniversary: 0 }
}

/** Accept an array or Set of rule ids; unknown and duplicate ids are dropped. */
function normalizeRuleIds(ruleIds) {
  const list = ruleIds instanceof Set ? [...ruleIds] : Array.isArray(ruleIds) ? ruleIds : []
  const out = []
  for (const raw of list) {
    const id = String(raw ?? '')
    if (RULE_IDS.has(id) && !out.includes(id)) out.push(id)
  }
  return out
}

/** The inner name of an Apple built-in label (_$!<Mobile>!$_), or null. */
function builtInLabelName(text) {
  if (!text.startsWith('_$!<') || !text.endsWith('>!$_')) return null
  return text.slice(4, -4).trim()
}

function capCodePoints(text, max) {
  let out = ''
  let count = 0
  for (const ch of text) {
    if (count >= max) break
    out += ch
    count++
  }
  return out
}

/** Remove characters that are not allowed in a TYPE parameter value, turn
 * whitespace runs into one hyphen, trim edge hyphens and cap the length. */
function cleanLabel(value) {
  let text = String(value ?? '')
  text = text.replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
  text = text.replace(/[";:,]/g, '')
  text = text.replace(/\s+/g, '-')
  text = text.replace(/^-+|-+$/g, '')
  return capCodePoints(text, MAX_LABEL_LENGTH)
}

/** Decide the standard TYPE token for one label. */
function decideLabel(raw) {
  const text = String(raw ?? '').trim()
  const builtIn = builtInLabelName(text)
  if (builtIn !== null) {
    const key = builtIn.toLowerCase()
    if (key === 'mobile') return { type: 'CELL' }
    if (key === 'home') return { type: 'HOME' }
    if (key === 'work') return { type: 'WORK' }
    if (key === 'other' || key === 'homepage') return { skipReason: SKIP_NO_EQUIVALENT }
    return plainLabel(builtIn)
  }
  return plainLabel(text)
}

function plainLabel(text) {
  const cleaned = cleanLabel(text)
  if (!cleaned) return { skipReason: SKIP_EMPTY_LABEL }
  return { type: `X-${cleaned}` }
}

function typeTokens(typeStr) {
  return String(typeStr ?? '')
    .split(/[,;]/)
    .map((token) => token.trim())
    .filter(Boolean)
}

function hasTypeToken(typeStr, token) {
  const needle = token.toLowerCase()
  return typeTokens(typeStr).some((existing) => existing.toLowerCase() === needle)
}

function appendType(typeStr, token) {
  return [...typeTokens(typeStr), token].join(', ')
}

/** The four-digit year of a birthday value, or '' when it has no year. */
function birthdayYear(raw) {
  const text = String(raw ?? '').trim()
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (match) return match[1]
  match = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  if (match) return match[1]
  return ''
}

/** True for the Apple 1604 placeholder BDAY line. */
function isPlaceholderBirthday(line) {
  if (getPropertyName(line) !== 'BDAY') return false
  const omitYear = parsePropertyParameters(line).find(
    (parameter) => parameter.name === OMIT_YEAR_PARAMETER
  )
  return !!omitYear && omitYear.value.trim() === OMIT_YEAR_VALUE
}

/** True when the card already has a real birthday that is not the 1604 placeholder. */
function hasRealBirthday(lines) {
  for (const line of lines) {
    if (typeof line !== 'string' || getPropertyName(line) !== 'BDAY') continue
    if (isPlaceholderBirthday(line)) continue
    if (parsePropertyParameters(line).some((parameter) => parameter.name === OMIT_YEAR_PARAMETER)) continue
    const raw = parseBirthdayLine(line)
    const year = birthdayYear(raw)
    if (year && year !== OMIT_YEAR_VALUE && isValidBirthdayValue(raw)) return true
  }
  return false
}

function isAnniversaryLabel(value) {
  const builtIn = builtInLabelName(String(value ?? '').trim())
  return builtIn !== null && builtIn.toLowerCase() === ANNIVERSARY_LABEL
}

function anniversaryValues(contact) {
  const values = []
  for (const line of Array.isArray(contact?.unknownLines) ? contact.unknownLines : []) {
    if (typeof line !== 'string' || getPropertyName(line) !== 'ANNIVERSARY') continue
    values.push(parsePropertyLine(line)?.value ?? '')
  }
  return values
}

function anniversaryCandidates(contact) {
  const custom = Array.isArray(contact?.custom) ? contact.custom : []
  const labelsByGroup = new Map()
  for (const item of custom) {
    if (!item || typeof item !== 'object') continue
    const group = typeof item.group === 'string' ? item.group : ''
    if (!group) continue
    if (normalizeVendorPropertyName(item.key) !== 'X-ABLABEL') continue
    if (!labelsByGroup.has(group)) labelsByGroup.set(group, String(item.value ?? ''))
  }

  const candidates = []
  for (let index = 0; index < custom.length; index++) {
    const item = custom[index]
    if (!item || typeof item !== 'object') continue
    if (normalizeVendorPropertyName(item.key) !== 'X-ABDATE') continue
    const group = typeof item.group === 'string' ? item.group : ''
    if (!group) continue
    if (!isAnniversaryLabel(labelsByGroup.get(group))) continue
    candidates.push({ index, group, value: String(item.value ?? '').trim() })
  }
  return { custom, candidates }
}

/**
 * Analyze and optionally rewrite one contact. The input is never mutated.
 * Returns { changed, contact, counts, changes, skipped }; `contact` is the
 * exact input object when nothing changed.
 */
function analyzeContact(contact, rules, removeOriginals) {
  const result = { changed: false, contact, counts: emptyCounts(), changes: [], skipped: [] }
  if (!contact || typeof contact !== 'object') return result

  let next = contact
  const setField = (name, value) => {
    next = { ...next, [name]: value }
    result.changed = true
  }
  const skip = (ruleId, reason, before) => {
    result.skipped.push({ ruleId, reason, before })
  }
  const change = (ruleId, before, after) => {
    result.counts[ruleId]++
    result.changes.push({ ruleId, before, after })
  }

  // ---- labels: grouped item + X-ABLabel -> standard TYPE ----
  if (rules.has('labels')) {
    for (const listName of MODEL_LISTS) {
      const items = Array.isArray(next[listName]) ? next[listName] : []
      if (items.length === 0) continue
      let listChanged = false
      const mapped = items.map((item) => {
        if (!item || typeof item !== 'object') return item
        const label = typeof item.label === 'string' ? item.label : ''
        if (!label) return item
        const decision = decideLabel(label)
        if (decision.skipReason) {
          skip('labels', decision.skipReason, label)
          return item
        }
        if (hasTypeToken(item.type, decision.type)) {
          skip('labels', SKIP_TYPE_SET, label)
          return item
        }
        listChanged = true
        change('labels', `X-ABLabel: ${label}`, `TYPE=${decision.type}`)
        const copy = { ...item, type: appendType(item.type, decision.type) }
        if (removeOriginals) delete copy.label
        return copy
      })
      if (listChanged) setField(listName, mapped)
    }
  }

  // ---- birthday-year: BDAY;X-APPLE-OMIT-YEAR=1604:<1604 date> ----
  if (rules.has('birthday-year')) {
    const lines = Array.isArray(next.unknownLines) ? next.unknownLines : []
    if (lines.length > 0) {
      if (hasRealBirthday(lines)) {
        // A real birthday wins; the 1604 placeholder must not survive beside it.
        const kept = lines.filter((line) => {
          if (!isPlaceholderBirthday(line)) return true
          skip('birthday-year', SKIP_BDAY_CONFLICT, line)
          return false
        })
        if (kept.length !== lines.length) setField('unknownLines', kept)
      } else {
        let linesChanged = false
        const mapped = lines.map((line) => {
          if (typeof line !== 'string' || getPropertyName(line) !== 'BDAY') return line
          if (!isPlaceholderBirthday(line)) return line
          const raw = parseBirthdayLine(line)
          if (birthdayYear(raw) !== OMIT_YEAR_VALUE) return line
          const info = getBirthday({ unknownLines: [line] })
          if (info.kind !== 'noyear') {
            skip('birthday-year', SKIP_NO_FORM, line)
            return line
          }
          let converted = setPropertyValue(line, info.canonical)
          if (removeOriginals) converted = removePropertyParameter(converted, OMIT_YEAR_PARAMETER)
          if (converted === line) return line
          linesChanged = true
          change('birthday-year', line, converted)
          return converted
        })
        if (linesChanged) setField('unknownLines', mapped)
      }
    }
  }

  // ---- anniversary: grouped X-ABDATE + Anniversary X-ABLabel ----
  if (rules.has('anniversary')) {
    const { custom, candidates } = anniversaryCandidates(next)
    if (candidates.length > 0) {
      if (next.sourceVersion !== '4.0') {
        // ANNIVERSARY is a vCard 4.0 property; never write it into a 2.1/3.0 card.
        for (const candidate of candidates) {
          skip('anniversary', SKIP_NEEDS40, candidate.value)
        }
      } else {
        const existing = anniversaryValues(next)
          .map((value) => value.trim())
          .filter(Boolean)
        const removeIndexes = new Set()
        const added = []
        const valid = []

        for (const candidate of candidates) {
          if (!candidate.value || !isValidBirthdayValue(candidate.value)) {
            skip('anniversary', SKIP_NO_FORM, candidate.value)
            continue
          }
          valid.push(candidate)
        }

        const distinct = [...new Set(valid.map((candidate) => candidate.value))]
        if (distinct.length > 1) {
          for (const candidate of valid) skip('anniversary', SKIP_MULTIPLE, candidate.value)
        } else {
          for (const candidate of valid) {
            // Already converted in an earlier run: the standard field holds the
            // same value, so remove the vendor copy in remove mode and stop.
            if (existing.includes(candidate.value)) {
              if (removeOriginals) removeIndexes.add(candidate.index)
              if (removeOriginals) {
                for (let index = 0; index < custom.length; index++) {
                  const sibling = custom[index]
                  if (!sibling || typeof sibling !== 'object') continue
                  if ((sibling.group ?? '') !== candidate.group) continue
                  if (normalizeVendorPropertyName(sibling.key) !== 'X-ABLABEL') continue
                  if (!isAnniversaryLabel(sibling.value)) continue
                  removeIndexes.add(index)
                }
              }
              continue
            }
            if (existing.length > 0) {
              skip('anniversary', SKIP_TARGET_SET, candidate.value)
              continue
            }
            existing.push(candidate.value)
            added.push(candidate.value)
            change(
              'anniversary',
              `X-ABDATE: ${candidate.value}`,
              `ANNIVERSARY: ${candidate.value}`
            )
            if (removeOriginals) {
              removeIndexes.add(candidate.index)
              for (let index = 0; index < custom.length; index++) {
                const sibling = custom[index]
                if (!sibling || typeof sibling !== 'object') continue
                if ((sibling.group ?? '') !== candidate.group) continue
                if (normalizeVendorPropertyName(sibling.key) !== 'X-ABLABEL') continue
                if (!isAnniversaryLabel(sibling.value)) continue
                removeIndexes.add(index)
              }
            }
          }
        }

        if (added.length > 0) {
          const lines = Array.isArray(next.unknownLines) ? next.unknownLines : []
          setField('unknownLines', [...lines, ...added.map((value) => formatAnniversaryLine(value))])
        }
        if (removeIndexes.size > 0) {
          setField(
            'custom',
            custom.filter((_, index) => !removeIndexes.has(index))
          )
        }
      }
    }
  }

  if (result.changed) result.contact = next
  return result
}

function buildNoEquivalent(contacts) {
  const scan = scanVendorFields(contacts)
  const out = []
  for (const [vendor, properties] of scan) {
    for (const [property, info] of properties) {
      if (property === GROUP_PREFIX_ENTRY) continue
      if (property === 'X-ABLABEL' || property === 'X-ABDATE') continue
      out.push({ vendor, property, lines: info.lines, contacts: info.contacts })
    }
  }
  out.sort((a, b) => {
    const vendor = a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0
    if (vendor !== 0) return vendor
    return a.property < b.property ? -1 : a.property > b.property ? 1 : 0
  })
  return out
}

function addSkipped(groups, ruleId, reason, before) {
  if (!groups.has(reason)) groups.set(reason, { reason, count: 0, examples: [] })
  const group = groups.get(reason)
  group.count++
  if (group.examples.length < MAX_EXAMPLES) {
    const text = String(before ?? '')
    const shown = text.length > 120 ? `${text.slice(0, 120)}…` : text
    if (!group.examples.includes(shown)) group.examples.push(shown)
  }
}

/**
 * Preview a conversion without changing anything.
 * Counts cover every rule so the dialog can show each rule's total even when
 * its checkbox is unticked. `total` and `contacts` cover only the requested
 * rules; `preview`, `skipped` and `noEquivalent` are for the dialog.
 */
export function scanConversions(contacts, ruleIds) {
  const list = Array.isArray(contacts) ? contacts : []
  const selected = new Set(normalizeRuleIds(ruleIds))
  const allRules = new Set(RULE_IDS)
  const counts = emptyCounts()
  const ruleContacts = new Map()
  const changedContacts = new Set()
  const preview = []
  const skipped = new Map()
  let total = 0

  for (const contact of list) {
    if (!contact || typeof contact !== 'object') continue
    const result = analyzeContact(contact, allRules, false)
    for (const rule of VENDOR_CONVERSION_RULES) {
      const amount = result.counts[rule.id] ?? 0
      counts[rule.id] += amount
      if (amount > 0) {
        if (!ruleContacts.has(rule.id)) ruleContacts.set(rule.id, new Set())
        ruleContacts.get(rule.id).add(contact.id)
      }
    }
    for (const change of result.changes) {
      if (!selected.has(change.ruleId)) continue
      total++
      changedContacts.add(contact.id)
      if (preview.length < MAX_PREVIEW_ROWS) {
        preview.push({
          ruleId: change.ruleId,
          contactId: contact.id,
          contactName: contact.fn,
          before: change.before,
          after: change.after,
        })
      }
    }
    for (const entry of result.skipped) {
      if (!selected.has(entry.ruleId)) continue
      addSkipped(skipped, entry.ruleId, entry.reason, entry.before)
    }
  }

  return {
    rules: VENDOR_CONVERSION_RULES.map((rule) => ({
      ...rule,
      count: counts[rule.id],
      contacts: ruleContacts.get(rule.id)?.size ?? 0,
    })),
    counts,
    total,
    contacts: changedContacts.size,
    preview,
    skipped: [...skipped.values()].sort((a, b) => b.count - a.count),
    noEquivalent: buildNoEquivalent(list),
  }
}

/**
 * Apply the requested rules to every contact. Returns new contacts (the input
 * is never mutated) and per-rule counts. Contacts with no applied change keep
 * their exact object reference, so a second run is a true no-op.
 */
export function convertVendorFields(contacts, ruleIds, options = {}) {
  const list = Array.isArray(contacts) ? contacts : []
  const rules = new Set(normalizeRuleIds(ruleIds))
  const removeOriginals = options?.removeOriginals === true
  const counts = emptyCounts()
  const changedContacts = []
  let total = 0

  const out = list.map((contact) => {
    if (!contact || typeof contact !== 'object') return contact
    const result = analyzeContact(contact, rules, removeOriginals)
    if (!result.changed) return contact
    for (const rule of VENDOR_CONVERSION_RULES) counts[rule.id] += result.counts[rule.id] ?? 0
    total += result.changes.length
    if (contact.id != null) changedContacts.push(contact.id)
    return result.contact
  })

  return { contacts: out, counts, total, changedContacts }
}

/** Every rule id, used as the dialog's all-ticked default. */
export function defaultVendorConversionRuleIds() {
  return VENDOR_CONVERSION_RULES.map((rule) => rule.id)
}

/** Apply-button text: "Apply (7 changes in 2 contacts)". */
export function formatVendorConvertApplyLabel(total, contacts) {
  const changes = Number.isFinite(total) ? total : 0
  const people = Number.isFinite(contacts) ? contacts : 0
  return `Apply (${changes} change${changes === 1 ? '' : 's'} in ${people} contact${people === 1 ? '' : 's'})`
}

/** Contacts the dialog's scope choice points at. */
export function resolveVendorConvertScope(scope, fileContacts, selectedContacts) {
  const file = Array.isArray(fileContacts) ? fileContacts : []
  const selected = Array.isArray(selectedContacts) ? selectedContacts : []
  return scope === 'selected' ? selected : file
}
