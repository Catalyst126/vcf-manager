// contact-identity.js
// Shared, pure rules for deciding whether two contacts are the same person.
// Used by the compare/cleanup feature and by file-state's UID checks, so
// there is exactly one definition of "same contact" in the app.
//
// Accuracy matters more than recall here: a UID mismatch is authoritative,
// a shared phone only counts when the names also match, and a name-only
// match is deliberately reported as "weak" so the UI can leave it opt-in.

import { getPropertyName, parsePropertyLine } from './vcard-parser.js'

/** A large name/phone/email bucket is bounded so one shared value cannot make
 * the duplicate finder do every possible pair. */
export const MAX_BUCKET_CANDIDATES = 50

export function bucketCandidates(map, key) {
  const bucket = map?.get(key)
  return bucket ? bucket.slice(0, MAX_BUCKET_CANDIDATES) : []
}

/** True when a line is a UID property, including a grouped item1.UID line. */
function isUidLine(line) {
  return getPropertyName(line) === 'UID'
}

/** First UID line with a value, including any property group or parameters. */
export function getUidLine(contact) {
  return (contact?.unknownLines ?? []).find((line) => isUidLine(line) && parsePropertyLine(line)?.value)
}

export function getUid(contact) {
  return parsePropertyLine(getUidLine(contact))?.value ?? ''
}

/** True when the contact carries a UID line. */
export function hasUid(contact) {
  return (contact?.unknownLines ?? []).some(isUidLine)
}

/** Generic display/comparison normalization: NFKC, trim, collapse spaces. */
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
}

export function normalizeEmail(value) {
  return normalizeText(value).toLowerCase().replace(/^mailto:/, '')
}

/** Digits only; strips punctuation, a leading '+', and a '00' intl prefix. */
export function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  return digits
}

function normalizeNameText(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** All normalized name spellings we're willing to match: FN, N in
 * given-first order, and N in family-first order. */
export function nameVariants(contact) {
  const out = new Set()
  const fn = normalizeNameText(contact?.fn)
  if (fn) out.add(fn)

  const n = contact?.n ?? {}
  const given = normalizeNameText(n.given)
  const additional = normalizeNameText(n.additional)
  const family = normalizeNameText(n.family)
  const prefix = normalizeNameText(n.prefix)
  const suffix = normalizeNameText(n.suffix)

  const givenFirst = [given, additional, family, prefix, suffix].filter(Boolean).join(' ')
  const familyFirst = [family, given, additional, prefix, suffix].filter(Boolean).join(' ')
  if (givenFirst) out.add(givenFirst)
  if (familyFirst) out.add(familyFirst)
  return out
}

export function emailsOf(contact) {
  return new Set((contact?.email ?? []).map((e) => normalizeEmail(e.value)).filter(Boolean))
}

export function phonesOf(contact) {
  return new Set((contact?.tel ?? []).map((t) => normalizePhone(t.value)).filter(Boolean))
}

function namesIntersect(a, b) {
  const bNames = nameVariants(b)
  for (const name of nameVariants(a)) {
    if (bNames.has(name)) return name
  }
  return ''
}

function namePartsVariants(contact) {
  const n = contact?.n ?? {}
  const given = normalizeNameText(n.given)
  const additional = normalizeNameText(n.additional)
  const family = normalizeNameText(n.family)
  const prefix = normalizeNameText(n.prefix)
  const suffix = normalizeNameText(n.suffix)
  const out = new Set()
  const givenFirst = [given, additional, family, prefix, suffix].filter(Boolean).join(' ')
  const familyFirst = [family, given, additional, prefix, suffix].filter(Boolean).join(' ')
  if (givenFirst) out.add(givenFirst)
  if (familyFirst) out.add(familyFirst)
  return out
}

function structuredNamesConflict(a, b) {
  const left = namePartsVariants(a)
  const right = namePartsVariants(b)
  if (left.size === 0 || right.size === 0) return false
  for (const name of left) if (right.has(name)) return false
  return true
}

const MIN_PHONE_DIGITS = 7
const INTERNATIONAL_PREFIX = /^(?:tel:\s*)?(?:\+|00)/i

function phonesIntersect(a, b) {
  const bPhones = (b?.tel ?? []).map((item) => ({
    digits: normalizePhone(item.value),
    international: INTERNATIONAL_PREFIX.test(String(item.value ?? '').trim()),
  }))
  for (const item of a?.tel ?? []) {
    const aPhone = normalizePhone(item.value)
    if (aPhone.length < MIN_PHONE_DIGITS) continue
    const aInternational = INTERNATIONAL_PREFIX.test(String(item.value ?? '').trim())
    for (const { digits: bPhone, international: bInternational } of bPhones) {
      if (bPhone.length < MIN_PHONE_DIGITS) continue
      if (aPhone === bPhone) return aPhone
      // A national number may match an international one by its tail. Two
      // numbers that both carry a country code must match in full.
      const oneIsNational = (!aInternational && aPhone.length === 10) || (!bInternational && bPhone.length === 10)
      if (oneIsNational && aPhone.length >= 10 && bPhone.length >= 10 && aPhone.slice(-10) === bPhone.slice(-10)) {
        return aPhone
      }
    }
  }
  return ''
}

/**
 * Returns null when the contacts are not the same, otherwise:
 * { reason: 'uid' | 'email' | 'phone-name' | 'name', strength, detail }
 *
 * Rules, in order:
 * 1. Both UIDs present: equal -> match, different -> never match.
 * 2. Shared email -> match, weak if the names disagree.
 * 3. Shared phone AND matching name -> match.
 * 4. Matching name with no email/phone on either side -> weak match.
 */
export function matchContacts(a, b) {
  if (!a || !b) return null

  const aUid = getUid(a)
  const bUid = getUid(b)
  if (aUid && bUid) {
    if (aUid !== bUid) return null
    return { reason: 'uid', strength: 'strong', detail: aUid }
  }

  const name = namesIntersect(a, b)
  const aEmails = emailsOf(a)
  const bEmails = emailsOf(b)
  for (const email of aEmails) {
    if (bEmails.has(email)) {
      const namesDiffer = nameVariants(a).size > 0 && nameVariants(b).size > 0 && !name
      return { reason: 'email', strength: namesDiffer ? 'weak' : 'strong', detail: email }
    }
  }

  if (name) {
    const phone = phonesIntersect(a, b)
    if (phone) return { reason: 'phone-name', strength: 'strong', detail: phone }
  }

  const aHasIdentifier = aEmails.size > 0 || phonesOf(a).size > 0
  const bHasIdentifier = bEmails.size > 0 || phonesOf(b).size > 0
  if (name && !aHasIdentifier && !bHasIdentifier && !structuredNamesConflict(a, b)) {
    return { reason: 'name', strength: 'weak', detail: name }
  }

  return null
}

function addTo(map, key, contact) {
  if (!key) return
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(contact)
}

/** Index a file's contacts once so matching many contacts stays fast. */
export function buildContactIndex(contacts) {
  const index = {
    byUid: new Map(),
    byEmail: new Map(),
    byPhone: new Map(),
    byPhoneTail: new Map(),
    byName: new Map(),
    nameOnly: new Map(),
    order: new Map(),
  }

  contacts.forEach((contact, i) => {
    index.order.set(contact, i)

    const uid = getUid(contact)
    if (uid) addTo(index.byUid, uid, contact)

    const emails = emailsOf(contact)
    const phones = phonesOf(contact)
    for (const email of emails) addTo(index.byEmail, email, contact)

    for (const phone of phones) {
      addTo(index.byPhone, phone, contact)
      if (phone.length >= 10) addTo(index.byPhoneTail, phone.slice(-10), contact)
    }

    for (const name of nameVariants(contact)) {
      addTo(index.byName, name, contact)
      if (!emails.size && !phones.size) addTo(index.nameOnly, name, contact)
    }
  })

  return index
}

const REASON_RANK = { uid: 0, email: 1, 'phone-name': 2, name: 3 }
const WEAK_MATCH_OFFSET = Object.keys(REASON_RANK).length

/**
 * Best match for one contact inside an index, or null.
 *
 * `exclude` lets a caller that needs one-to-one pairing (compareTwoFiles)
 * skip contacts that are already taken. The best remaining candidate wins,
 * so duplicate contacts in either file pair with duplicates in the other
 * instead of all collapsing onto the same contact.
 */
export function findMatch(contact, index, exclude = null) {
  const uid = getUid(contact)
  if (uid) {
    const exact = index.byUid.get(uid)?.find((candidate) => !exclude?.has(candidate))
    if (exact) return { contact: exact, reason: 'uid', strength: 'strong', detail: uid }
  }

  const emails = emailsOf(contact)
  const phones = phonesOf(contact)
  const buckets = []
  const collect = (map, key) => {
    const bucket = map.get(key)
    if (bucket) buckets.push(bucket)
  }

  for (const email of emails) collect(index.byEmail, email)
  for (const phone of phones) {
    if (phone.length >= MIN_PHONE_DIGITS) collect(index.byPhone, phone)
    if (phone.length >= 10) collect(index.byPhoneTail, phone.slice(-10))
  }

  if (!emails.size && !phones.size) {
    for (const name of nameVariants(contact)) collect(index.nameOnly, name)
  }

  let best = null
  let bestRank = Infinity
  const strongestRank = emails.size ? REASON_RANK.email : phones.size ? REASON_RANK['phone-name'] : REASON_RANK.name + WEAK_MATCH_OFFSET
  const visited = new Set()
  for (const bucket of buckets) {
    for (const candidate of bucket) {
      if (bestRank === strongestRank && index.order.get(candidate) >= index.order.get(best.contact)) break
      if (exclude?.has(candidate) || visited.has(candidate)) continue
      visited.add(candidate)
      const result = matchContacts(contact, candidate)
      if (!result) continue
      const rank = REASON_RANK[result.reason] + (result.strength === 'weak' ? WEAK_MATCH_OFFSET : 0)
      if (rank < bestRank || (rank === bestRank && index.order.get(candidate) < index.order.get(best.contact))) {
        best = { contact: candidate, ...result }
        bestRank = rank
      }
    }
  }
  return best
}
