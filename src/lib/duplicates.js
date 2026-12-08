// duplicates.js
// Pure duplicate-finding and merge logic for contacts inside ONE file.
// No DOM, no stores, no network. Matching reuses contact-identity.js exactly,
// so the duplicate finder and the Compare feature can never disagree about
// what "the same contact" means.
//
// Accuracy is deliberately preferred over recall:
// - contacts with no real name, email or phone are ignored entirely;
// - name-only pairs are opt-in;
// - a connected group that is not a clique is marked "chained";
// - merging never silently drops a list value.

import {
  bucketCandidates,
  buildContactIndex,
  emailsOf,
  getUid,
  getUidLine,
  matchContacts,
  MAX_BUCKET_CANDIDATES,
  nameVariants,
  normalizeEmail,
  normalizePhone,
  normalizeText,
  phonesOf,
} from './contact-identity.js'
import { getCategories, normalizeCategoryNames } from './categories.js'
import { newId } from './id.js'
import { getPropertyName, PRIMARY_TEXT_FIELDS, propertyGroup, splitRawProperty, stripPropertyGroup } from './vcard-parser.js'
import { formatCategoriesLine, formatPrimaryTextLine } from './vcard-writer.js'

export const NOTE_KEEP_BOTH = 'both'

const NAME_PARTS = ['family', 'given', 'additional', 'prefix', 'suffix']

const SINGLE_FIELDS = [
  { field: 'fn', label: 'Full name' },
  { field: 'n', label: 'Name parts' },
  { field: 'org', label: 'Organization' },
  { field: 'title', label: 'Title' },
  { field: 'nickname', label: 'Nickname' },
  { field: 'note', label: 'Note' },
  { field: 'bday', label: 'Birthday' },
  { field: 'photo', label: 'Photo' },
  { field: 'uid', label: 'UID' },
]

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function safeContact(contact) {
  return contact && typeof contact === 'object' ? contact : {}
}

function namePartsOf(contact) {
  const n = safeContact(contact).n
  const source = n && typeof n === 'object' ? n : {}
  const out = {}
  for (const part of NAME_PARTS) out[part] = String(source[part] ?? '')
  return out
}

function unknownLinesOf(contact) {
  return asArray(safeContact(contact).unknownLines).filter((line) => typeof line === 'string')
}

function linesFor(contact, property) {
  return unknownLinesOf(contact).filter((line) => getPropertyName(line) === property)
}

/** True when a contact has no real name, email or phone. The parser fills an
 * otherwise empty card with the synthetic name "(no name)" (or a name made
 * only of N separators such as "; ; ; ;"), which must not be allowed to match
 * another empty card. */
export function isBlankContact(contact) {
  const c = safeContact(contact)
  const fn = normalizeText(c.fn)
  const hasRealName = Boolean(fn.replace(/[\s;,]+/g, '')) && fn !== '(no name)'
  const parts = namePartsOf(c)
  const hasNamePart = NAME_PARTS.some((part) => normalizeText(parts[part]))
  return !hasRealName && !hasNamePart && emailsOf(c).size === 0 && phonesOf(c).size === 0
}

function addressParts(adr) {
  const a = adr && typeof adr === 'object' ? adr : {}
  return [a.poBox, a.ext, a.street, a.city, a.region, a.postalCode, a.country].map((value) => normalizeText(value))
}

function addressIsFilled(adr) {
  return addressParts(adr).some(Boolean)
}

function addressIdentityKey(adr) {
  return JSON.stringify([...fieldTypeAndLabel(adr), ...addressParts(adr), splitRawProperty(adr?.rawLine)?.value ?? ''])
}

function fieldTypeAndLabel(item) {
  return [
    normalizeText(item?.type).toLowerCase(),
    String(item?.label ?? '').trim(),
    item?.preference ?? '',
    asArray(item?.params).map(({ name, value }) => JSON.stringify([name, value])).sort(),
  ]
}

/** Count the fields that carry contact data. Used only to pick a sensible
 * default "keep this contact" choice; it never affects matching. */
export function countFilledFields(contact) {
  const c = safeContact(contact)
  let count = 0

  const fn = normalizeText(c.fn)
  if (fn.replace(/[\s;,]+/g, '') && fn !== '(no name)') count++

  const parts = namePartsOf(c)
  for (const part of NAME_PARTS) if (normalizeText(parts[part])) count++

  for (const field of ['org', 'title', 'nickname', 'note']) if (normalizeText(c[field])) count++

  count += asArray(c.tel).filter((t) => normalizePhone(t?.value)).length
  count += asArray(c.email).filter((e) => normalizeEmail(e?.value)).length
  count += asArray(c.url).filter((u) => normalizeText(u?.value)).length
  count += asArray(c.adr).filter(addressIsFilled).length
  count += asArray(c.custom).filter((x) => normalizeText(x?.key)).length

  for (const line of unknownLinesOf(c)) {
    const property = getPropertyName(line)
    if (!property || ['UID', 'PRODID', 'REV', 'CATEGORIES'].includes(property)) continue
    if (normalizeText(line.slice(line.indexOf(':') + 1))) count++
  }

  return count
}

function compareContactIds(a, b) {
  const aId = String(a?.id ?? '')
  const bId = String(b?.id ?? '')
  return aId < bId ? -1 : aId > bId ? 1 : 0
}

function comparePrimaryCandidates(a, b, scoreA, scoreB) {
  if (scoreA !== scoreB) return scoreB - scoreA
  const aUid = getUid(a)
  const bUid = getUid(b)
  if (aUid && !bUid) return -1
  if (bUid && !aUid) return 1
  if (aUid !== bUid) return aUid < bUid ? -1 : 1
  return compareContactIds(a, b)
}

/** The contact with the most filled fields. Ties prefer a UID, then the
 * lowest contact id, so file order never changes the default primary. */
export function defaultPrimaryId(contacts) {
  let best = null
  let bestScore = -1
  for (const contact of asArray(contacts)) {
    if (!contact || typeof contact !== 'object') continue
    const score = countFilledFields(contact)
    if (!best || comparePrimaryCandidates(contact, best, score, bestScore) < 0) {
      best = contact
      bestScore = score
    }
  }
  return best?.id ?? null
}

function telIdentityKey(item) {
  return JSON.stringify([...fieldTypeAndLabel(item), normalizePhone(item?.value)])
}

function emailIdentityKey(item) {
  return JSON.stringify([...fieldTypeAndLabel(item), normalizeEmail(item?.value)])
}

function urlIdentityKey(item) {
  return JSON.stringify([...fieldTypeAndLabel(item), normalizeText(item?.value)])
}

function customIdentityKey(item) {
  return JSON.stringify([normalizeText(item?.key).toUpperCase(), normalizeText(item?.value), ...fieldTypeAndLabel(item)])
}

function customUnionKey(item) {
  const key = normalizeText(item?.key).toUpperCase()
  if (!key) return ''
  return JSON.stringify([normalizeText(item?.group).toLowerCase(), customIdentityKey(item)])
}

const GROUPED_LIST_KEYS = {
  tel: telIdentityKey,
  email: emailIdentityKey,
  adr: addressIdentityKey,
  url: urlIdentityKey,
  custom: customIdentityKey,
}

function groupMembers(contact) {
  const groups = new Map()
  function add(group, kind, value) {
    if (!group) return
    const key = group.toLowerCase()
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(JSON.stringify([kind, value]))
  }
  for (const [field, key] of Object.entries(GROUPED_LIST_KEYS)) {
    for (const item of asArray(contact[field])) {
      if (item?.group) add(item.group, field, key(item))
    }
  }
  for (const [field, header] of Object.entries(contact.primaryHeaders ?? {})) {
    add(propertyGroup(header), field, [stripPropertyGroup(header), contact[field], stripPropertyGroup(contact[`${field}RawLine`])])
  }
  for (const line of [...unknownLinesOf(contact), ...asArray(contact.extraModeledLines)]) {
    add(propertyGroup(line), 'raw', stripPropertyGroup(line))
  }
  return groups
}

// A writer may rename a group. Its members still have to stay together.
function groupKeys(contact) {
  return [...groupMembers(contact).values()]
    .filter((members) => members.length > 1)
    .map((members) => JSON.stringify(members.sort())).sort()
}

function sortedListKeys(items, keyFn) {
  const keys = []
  for (const item of asArray(items)) {
    if (!item || typeof item !== 'object') continue
    const key = keyFn(item)
    if (!key) continue
    keys.push(key)
  }
  keys.sort()
  return keys
}

function sameStringArrays(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameText(a, b) {
  return normalizeText(a) === normalizeText(b)
}

function sameNameParts(a, b) {
  const left = namePartsOf(a)
  const right = namePartsOf(b)
  return NAME_PARTS.every((part) => sameText(left[part], right[part]))
}

/** True when every modeled field is equal. Phones, emails, URLs and addresses
 * are compared as sets, so reordering them is not a difference. The internal
 * id, the edited flag and the original raw snapshot are ignored. */
export function isIdentical(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false

  if (String(a.sourceVersion ?? '') !== String(b.sourceVersion ?? '')) return false

  for (const field of ['fn', 'org', 'title', 'nickname', 'note']) {
    if (!sameText(a[field], b[field])) return false
  }
  if (!sameNameParts(a, b)) return false
  if (stripPropertyGroup(a.nRawLine) !== stripPropertyGroup(b.nRawLine)) return false
  if (stripPropertyGroup(a.orgRawLine) !== stripPropertyGroup(b.orgRawLine)) return false
  if (stripPropertyGroup(a.nicknameRawLine) !== stripPropertyGroup(b.nicknameRawLine)) return false
  if (PRIMARY_TEXT_FIELDS.some((field) =>
    stripPropertyGroup(a.primaryHeaders?.[field]) !== stripPropertyGroup(b.primaryHeaders?.[field]))) return false
  if (!sameStringArrays(groupKeys(a), groupKeys(b))) return false

  if (!sameStringArrays(sortedListKeys(a.tel, telIdentityKey), sortedListKeys(b.tel, telIdentityKey))) return false
  if (!sameStringArrays(sortedListKeys(a.email, emailIdentityKey), sortedListKeys(b.email, emailIdentityKey))) return false
  if (!sameStringArrays(sortedListKeys(a.url, urlIdentityKey), sortedListKeys(b.url, urlIdentityKey))) return false
  if (!sameStringArrays(sortedListKeys(a.adr, addressIdentityKey), sortedListKeys(b.adr, addressIdentityKey))) return false

  if (!sameStringArrays(sortedListKeys(a.custom, customIdentityKey), sortedListKeys(b.custom, customIdentityKey))) return false
  if (!sameStringArrays(asArray(a.extraModeledLines), asArray(b.extraModeledLines))) return false

  const leftLines = unknownLinesOf(a)
  const rightLines = unknownLinesOf(b)
  if (leftLines.length !== rightLines.length) return false
  for (let i = 0; i < leftLines.length; i++) if (leftLines[i] !== rightLines[i]) return false

  return true
}

function candidateContacts(contact, index) {
  const candidates = new Set()

  const uid = getUid(contact)
  if (uid) {
    for (const candidate of bucketCandidates(index.byUid, uid)) candidates.add(candidate)
  }

  for (const email of emailsOf(contact)) {
    for (const candidate of bucketCandidates(index.byEmail, email)) candidates.add(candidate)
  }

  for (const phone of phonesOf(contact)) {
    for (const candidate of bucketCandidates(index.byPhone, phone)) candidates.add(candidate)
    if (phone.length >= 10) {
      for (const candidate of bucketCandidates(index.byPhoneTail, phone.slice(-10))) candidates.add(candidate)
    }
  }

  for (const name of nameVariants(contact)) {
    for (const candidate of bucketCandidates(index.byName, name)) candidates.add(candidate)
  }

  return candidates
}

function createUnionFind(items) {
  const parent = new Map(items.map((item) => [item, item]))
  const rank = new Map(items.map((item) => [item, 0]))

  function find(item) {
    let root = item
    while (parent.get(root) !== root) root = parent.get(root)
    let current = item
    while (parent.get(current) !== current) {
      const next = parent.get(current)
      parent.set(current, root)
      current = next
    }
    return root
  }

  function union(a, b) {
    let rootA = find(a)
    let rootB = find(b)
    if (rootA === rootB) return
    const rankA = rank.get(rootA) ?? 0
    const rankB = rank.get(rootB) ?? 0
    if (rankA < rankB) {
      parent.set(rootA, rootB)
    } else if (rankA > rankB) {
      parent.set(rootB, rootA)
    } else {
      parent.set(rootB, rootA)
      rank.set(rootA, rankA + 1)
    }
  }

  return { find, union }
}

/**
 * Find connected groups of duplicates inside one contact list.
 *
 * Returns [] for bad/empty input. Each group has the contacts in file order,
 * their ids, every matched pair with its Compare reason, a `chained` flag
 * (the group is not a complete graph), an `identical` flag, and a default
 * primary id. Name-only pairs are excluded unless matchNameOnly is true.
 */
export function findDuplicateGroups(contacts, options = {}) {
  const matchNameOnly = Boolean(options?.matchNameOnly)
  const seenIds = new Set()
  const duplicateIds = new Set()
  const candidates = asArray(contacts).filter((contact) => typeof contact?.id === 'string' && contact.id)
  for (const contact of candidates) {
    if (seenIds.has(contact.id)) {
      duplicateIds.add(contact.id)
      continue
    }
    seenIds.add(contact.id)
  }
  const input = candidates.filter((contact) => !duplicateIds.has(contact.id) && !isBlankContact(contact))
  if (input.length < 2) return Object.assign([], { duplicateIds: [...duplicateIds] })

  const index = buildContactIndex(input)
  const buckets = [index.byUid, index.byEmail, index.byPhone, index.byPhoneTail]
  if (matchNameOnly) buckets.push(index.nameOnly)
  const limited = buckets.some((map) => [...map.values()].some((contacts) => contacts.length > MAX_BUCKET_CANDIDATES))
  const unionFind = createUnionFind(input)
  const seenPairs = new Set()
  const edges = []

  for (const contact of input) {
    const contactOrder = index.order.get(contact)
    for (const candidate of candidateContacts(contact, index)) {
      if (candidate === contact) continue
      const candidateOrder = index.order.get(candidate)
      if (candidateOrder === undefined) continue

      const low = Math.min(contactOrder, candidateOrder)
      const high = Math.max(contactOrder, candidateOrder)
      const pairKey = `${low}:${high}`
      if (seenPairs.has(pairKey)) continue
      seenPairs.add(pairKey)

      const match = matchContacts(contact, candidate)
      if (!match) continue
      if (!matchNameOnly && match.reason === 'name') continue

      edges.push({
        a: contact,
        b: candidate,
        reason: match.reason,
        strength: match.strength,
        detail: match.detail,
      })
      unionFind.union(contact, candidate)
    }
  }

  if (edges.length === 0) return Object.assign([], { duplicateIds: [...duplicateIds], limited })

  const contactsByRoot = new Map()
  for (const contact of input) {
    const root = unionFind.find(contact)
    if (!contactsByRoot.has(root)) contactsByRoot.set(root, [])
    contactsByRoot.get(root).push(contact)
  }

  const edgesByRoot = new Map()
  for (const edge of edges) {
    const root = unionFind.find(edge.a)
    if (!edgesByRoot.has(root)) edgesByRoot.set(root, [])
    edgesByRoot.get(root).push(edge)
  }

  const groups = []
  for (const [root, groupContacts] of contactsByRoot) {
    if (groupContacts.length < 2) continue
    const groupEdges = edgesByRoot.get(root) ?? []
    const completePairs = (groupContacts.length * (groupContacts.length - 1)) / 2
    const reasons = []
    for (const edge of groupEdges) {
      if (!reasons.includes(edge.reason)) reasons.push(edge.reason)
    }

    groups.push({
      id: groupContacts.map((contact) => contact.id).sort().join('|'),
      contactIds: groupContacts.map((contact) => contact.id),
      contacts: groupContacts,
      pairs: groupEdges.map((edge) => ({
        aId: edge.a.id,
        bId: edge.b.id,
        reason: edge.reason,
        strength: edge.strength,
        detail: edge.detail,
      })),
      reasons,
      chained: groupEdges.length < completePairs,
      identical: groupContacts.every((contact) => isIdentical(groupContacts[0], contact)),
      primaryId: defaultPrimaryId(groupContacts),
    })
  }

  groups.sort((a, b) => index.order.get(a.contacts[0]) - index.order.get(b.contacts[0]))
  groups.duplicateIds = [...duplicateIds]
  groups.limited = limited
  return groups
}

function singleFieldValue(contact, field) {
  const c = safeContact(contact)
  if (field === 'bday') return linesFor(c, 'BDAY')
  if (field === 'photo') return linesFor(c, 'PHOTO')
  if (field === 'uid') return getUid(c)
  const header = c.primaryHeaders?.[field] ?? ''
  const rawLine = c[`${field}RawLine`] ?? ''
  if (field === 'n') return { ...namePartsOf(c), header, rawLine }
  return { text: String(c[field] ?? ''), header, rawLine }
}

function isEmptyFieldValue(field, value) {
  if (field === 'bday' || field === 'photo') return !Array.isArray(value) || value.length === 0
  if (field === 'uid') return !value
  if (value.header || value.rawLine) return false
  if (field === 'n') return NAME_PARTS.every((part) => !normalizeText(value[part]))
  return !normalizeText(value.text)
}

function fieldValuesEqual(field, a, b) {
  if (field === 'uid') return a === b
  if (field === 'bday' || field === 'photo') return JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
  if (a.header !== b.header || a.rawLine !== b.rawLine) return false
  if (field === 'n') return NAME_PARTS.every((part) => normalizeText(a[part]) === normalizeText(b[part]))
  return normalizeText(a.text) === normalizeText(b.text)
}

function displayFieldValue(field, value) {
  if (value.rawLine) return value.rawLine
  if (field === 'n') {
    const parts = [
      ['Family', value?.family],
      ['Given', value?.given],
      ['Additional', value?.additional],
      ['Prefix', value?.prefix],
      ['Suffix', value?.suffix],
    ]
      .filter(([, part]) => normalizeText(part))
      .map(([label, part]) => `${label}: ${normalizeText(part)}`)
      .join(' · ')
    return value.header ? `${value.header} ${parts}` : parts
  }
  if (field === 'photo') {
    const lines = asArray(value)
    if (lines.length === 0) return ''
    const length = lines.reduce((total, line) => total + String(line).length, 0)
    return `Photo data (${length} characters)`
  }
  if (field === 'bday') return asArray(value).join(' · ')
  if (field === 'uid') return value
  return value.header ? `${value.header} ${value.text}` : value.text
}

/** One descriptor per single-value conflict. Empty values are not options;
 * the default is the primary value when it is non-empty, otherwise the first
 * non-empty value by contact ID. */
export function findMergeConflicts(groupContacts, primaryId) {
  const contacts = asArray(groupContacts).filter((contact) => contact && typeof contact === 'object')
  if (contacts.length < 2) return []

  const primary = contacts.find((contact) => contact.id === primaryId) ?? contacts[0]
  contacts.sort(compareContactIds)
  const conflicts = []

  for (const { field, label } of SINGLE_FIELDS) {
    const distinct = []
    for (const contact of contacts) {
      const value = singleFieldValue(contact, field)
      if (isEmptyFieldValue(field, value)) continue
      if (!distinct.some((option) => fieldValuesEqual(field, option.value, value))) {
        distinct.push({ contactId: contact.id, value })
      }
    }
    if (distinct.length < 2) continue

    const primaryValue = singleFieldValue(primary, field)
    let defaultContactId = distinct[0].contactId
    if (!isEmptyFieldValue(field, primaryValue)) {
      const primaryOption = distinct.find((option) => fieldValuesEqual(field, option.value, primaryValue))
      if (primaryOption) defaultContactId = primaryOption.contactId
    }

    conflicts.push({
      field,
      label,
      options: distinct.map((option) => ({
        contactId: option.contactId,
        value: option.value,
        display: displayFieldValue(field, option.value),
      })),
      defaultContactId,
      allowKeepBoth: field === 'note',
      requiresChoice: field === 'photo' || field === 'bday' || field === 'uid' ||
        ((field === 'n' || field === 'org') && distinct.some(({ value }) => value.rawLine)),
    })
  }

  return conflicts
}

function readChoice(choices, field) {
  if (!choices) return undefined
  if (choices instanceof Map) return choices.get(field)
  if (typeof choices === 'object' && Object.prototype.hasOwnProperty.call(choices, field)) return choices[field]
  return undefined
}

function chosenContact(contacts, choice) {
  if (typeof choice !== 'string') return null
  return contacts.find((contact) => contact.id === choice) ?? null
}

function chooseFieldValue(contacts, primary, field, choices) {
  const primaryValue = singleFieldValue(primary, field)
  const choice = readChoice(choices, field)

  const selected = chosenContact(contacts, choice)
  if (selected) {
    const value = singleFieldValue(selected, field)
    if (!isEmptyFieldValue(field, value)) return value
  }

  if (!isEmptyFieldValue(field, primaryValue)) return primaryValue
  for (const contact of contacts) {
    const value = singleFieldValue(contact, field)
    if (!isEmptyFieldValue(field, value)) return value
  }
  return primaryValue
}

function distinctNotes(contacts) {
  const notes = []
  for (const contact of contacts) {
    const value = singleFieldValue(contact, 'note')
    if (!isEmptyFieldValue('note', value) && !notes.some((note) => fieldValuesEqual('note', note, value))) notes.push(value)
  }
  return notes
}

function unionList(contacts, field, keyFn) {
  const seen = new Set()
  const usedIds = new Set()
  const out = []
  for (const contact of contacts) {
    for (const item of asArray(safeContact(contact)[field])) {
      if (!item || typeof item !== 'object') continue
      const valueKey = keyFn(item)
      if (!valueKey) continue
      const key = item.group ? JSON.stringify([item.group.toLowerCase(), valueKey]) : valueKey
      if (seen.has(key)) continue
      seen.add(key)
      const copy = { ...item }
      if (copy.id) {
        if (usedIds.has(copy.id)) copy.id = newId(field)
        usedIds.add(copy.id)
      }
      out.push(copy)
    }
  }
  return out
}

function mergeUnknownLines(contacts, primary, choices) {
  const birthdayLines = chooseFieldValue(contacts, primary, 'bday', choices)
  const photoLines = chooseFieldValue(contacts, primary, 'photo', choices)
  const uidContact = chosenContact(contacts, readChoice(choices, 'uid'))
  const uidLine = getUidLine(uidContact) ?? getUidLine(primary) ?? contacts.map(getUidLine).find(Boolean)

  const out = []
  const seen = new Set()
  const propertiesPresent = new Set()

  function add(line) {
    if (typeof line !== 'string') return
    const property = getPropertyName(line)
    if (property === 'VERSION' || property === 'BEGIN' || property === 'END') return
    if ((property === 'CATEGORIES' && !propertyGroup(line)) || property === 'BDAY' || property === 'PHOTO') return
    if (property === 'UID' && line !== uidLine) return
    if ((property === 'UID' || property === 'PRODID' || property === 'REV') && propertiesPresent.has(property)) return
    if (seen.has(line)) return
    seen.add(line)
    if (property) propertiesPresent.add(property)
    out.push(line)
  }

  for (const line of unknownLinesOf(primary)) add(line)
  for (const contact of contacts) {
    if (contact === primary) continue
    for (const line of unknownLinesOf(contact)) add(line)
  }

  for (const line of birthdayLines) {
    if (seen.has(line)) continue
    seen.add(line)
    out.push(line)
  }
  for (const line of photoLines) {
    if (seen.has(line)) continue
    seen.add(line)
    out.push(line)
  }

  const groupedNames = new Set(getCategories({ unknownLines: out }).map((name) => name.toLowerCase()))
  const remaining = normalizeCategoryNames(contacts.flatMap(getCategories))
    .filter((name) => !groupedNames.has(name.toLowerCase()))
  if (remaining.length) out.push(formatCategoriesLine(remaining))
  return out
}

function separateSourceGroups(contacts, primary) {
  const byContact = new Map(contacts.map((contact) => [contact, groupMembers(contact)]))
  const reserved = new Set([...byContact.values()].flatMap((groups) => [...groups.keys()]))
  const used = new Map(byContact.get(primary))
  let sequence = 0
  return contacts.map((contact) => {
    if (contact === primary) return contact
    const replacements = new Map()
    for (const [key, members] of byContact.get(contact)) {
      const previous = used.get(key)
      if (previous && !sameStringArrays(previous.toSorted(), members.toSorted())) {
        let group
        do group = `item${++sequence}`
        while (reserved.has(group))
        replacements.set(key, group)
      } else {
        used.set(key, members)
      }
    }
    if (!replacements.size) return contact

    function rewriteLine(line) {
      const group = propertyGroup(line)
      const replacement = replacements.get(group.toLowerCase())
      return replacement ? `${replacement}.${stripPropertyGroup(line)}` : line
    }
    const rebased = { ...contact }
    for (const field of Object.keys(GROUPED_LIST_KEYS)) {
      rebased[field] = asArray(contact[field]).map((item) => {
        const group = replacements.get(item?.group?.toLowerCase())
        return group ? { ...item, group } : item
      })
    }
    for (const field of ['nRawLine', 'orgRawLine', 'nicknameRawLine']) {
      if (contact[field]) rebased[field] = rewriteLine(contact[field])
    }
    rebased.primaryHeaders = Object.fromEntries(Object.entries(contact.primaryHeaders ?? {})
      .map(([field, header]) => [field, rewriteLine(header)]))
    for (const field of ['unknownLines', 'extraModeledLines']) {
      rebased[field] = asArray(contact[field]).map(rewriteLine)
    }
    return rebased
  })
}

/**
 * Build the merged contact without touching any store. The primary keeps its
 * id, UID, source version and original raw snapshot. Lists are unioned; single
 * values use the primary value, the first non-empty other value, or the
 * user's per-conflict choice. CATEGORIES are unioned through categories.js.
 */
export function buildMerge(groupContacts, primaryId, choices = {}) {
  const input = asArray(groupContacts).filter((contact) => contact && typeof contact === 'object')
  const primary = input.find((contact) => contact.id === primaryId) ?? input[0]
  if (!primary) return null
  const ordered = input.toSorted(compareContactIds)

  const conflicts = findMergeConflicts(ordered, primary.id)
  for (const conflict of conflicts) {
    if (!conflict.requiresChoice) continue
    const choice = readChoice(choices, conflict.field)
    if (!conflict.options.some((option) => option.contactId === choice)) return null
  }

  const chosenIds = new Set(SINGLE_FIELDS.map(({ field }) => readChoice(choices, field)))
  const distinct = ordered.filter((contact) =>
    contact === primary || chosenIds.has(contact.id) || !isIdentical(primary, contact))
  const contacts = separateSourceGroups(distinct, primary)
  const fields = Object.fromEntries(PRIMARY_TEXT_FIELDS.map((field) =>
    [field, chooseFieldValue(contacts, primary, field, choices)]))
  const extraModeledLines = [...new Set([primary, ...contacts].flatMap((item) => asArray(item.extraModeledLines)))]
  if (readChoice(choices, 'note') === NOTE_KEEP_BOTH) {
    const notes = distinctNotes(contacts)
    if (notes.length > 1 && notes.some(({ header }) => header)) {
      for (const note of notes) {
        if (!fieldValuesEqual('note', note, fields.note)) {
          extraModeledLines.push(formatPrimaryTextLine('note', note.header, note.text))
        }
      }
    } else if (notes.length > 1) {
      fields.note = { text: notes.map(({ text }) => text).join('\n\n'), header: '' }
    }
  }
  const merged = {
    ...primary,
    id: primary.id,
    sourceVersion: primary.sourceVersion,
    fn: fields.fn.text,
    n: namePartsOf({ n: fields.n }),
    nRawLine: fields.n.rawLine,
    org: fields.org.text,
    orgRawLine: fields.org.rawLine,
    title: fields.title.text,
    nickname: fields.nickname.text,
    nicknameRawLine: fields.nickname.rawLine,
    note: fields.note.text,
    primaryHeaders: Object.fromEntries(Object.entries(fields)
      .filter(([, value]) => value.header).map(([field, value]) => [field, value.header])),
    extraModeledLines,
    tel: unionList(contacts, 'tel', telIdentityKey),
    email: unionList(contacts, 'email', emailIdentityKey),
    url: unionList(contacts, 'url', urlIdentityKey),
    adr: unionList(contacts, 'adr', addressIdentityKey),
    custom: unionList(contacts, 'custom', customUnionKey),
    unknownLines: mergeUnknownLines(contacts, primary, choices),
    raw: primary.raw,
    edited: true,
  }
  const dropped = []
  for (const conflict of conflicts) {
    if (conflict.field === 'note' && readChoice(choices, 'note') === NOTE_KEEP_BOTH) continue
    const chosenValue = chooseFieldValue(ordered, primary, conflict.field, choices)
    for (const option of conflict.options) {
      if (!fieldValuesEqual(conflict.field, option.value, chosenValue)) {
        const value = option.value.text ?? option.value
        dropped.push({ field: conflict.field, label: conflict.label, contactId: option.contactId, value })
      }
    }
  }
  Object.defineProperty(merged, 'mergeDropped', { value: dropped, enumerable: false })
  return merged
}

/** Which identical groups the bulk button may act on, and how many contacts
 * that would remove. */
export function getIdenticalMergePlan(groups) {
  const identicalGroups = asArray(groups).filter(
    (group) => group && group.identical === true && asArray(group.contacts).length >= 2
  )
  let removedCount = 0
  for (const group of identicalGroups) removedCount += group.contacts.length - 1
  return { groups: identicalGroups, removedCount }
}
