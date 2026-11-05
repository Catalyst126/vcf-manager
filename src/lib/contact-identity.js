// contact-identity.js
// Shared, pure rules for deciding whether two contacts are the same person.
// Used by the compare/cleanup feature and by file-state's UID checks, so
// there is exactly one definition of "same contact" in the app.
//
// Accuracy matters more than recall here: a UID mismatch is authoritative,
// a shared phone only counts when the names also match, and a name-only
// match is deliberately reported as "weak" so the UI can leave it opt-in.

/** True when a line looks like a UID property (UID: or UID;params:). */
function isUidLine(line) {
  const lower = String(line ?? '').toLowerCase()
  return lower.startsWith('uid:') || lower.startsWith('uid;')
}

/** The contact's raw UID value, or '' when there is none. */
export function getUid(contact) {
  const line = (contact?.unknownLines ?? []).find(isUidLine)
  if (!line) return ''
  const idx = line.indexOf(':')
  return idx === -1 ? '' : line.slice(idx + 1).trim()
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

function phonesIntersect(a, b) {
  const aPhones = phonesOf(a)
  const bPhones = phonesOf(b)
  for (const aPhone of aPhones) {
    for (const bPhone of bPhones) {
      if (aPhone === bPhone) return aPhone
      if (aPhone.length >= 10 && bPhone.length >= 10 && aPhone.slice(-10) === bPhone.slice(-10)) {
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
 * 2. Shared email -> match.
 * 3. Shared phone AND matching name -> match.
 * 4. Matching name with no conflicting email/phone on both sides -> weak match.
 */
export function matchContacts(a, b) {
  if (!a || !b) return null

  const aUid = getUid(a)
  const bUid = getUid(b)
  if (aUid && bUid) {
    if (aUid.toLowerCase() !== bUid.toLowerCase()) return null
    return { reason: 'uid', strength: 'strong', detail: aUid }
  }

  const aEmails = emailsOf(a)
  const bEmails = emailsOf(b)
  for (const email of aEmails) {
    if (bEmails.has(email)) return { reason: 'email', strength: 'strong', detail: email }
  }

  const name = namesIntersect(a, b)
  if (name) {
    const phone = phonesIntersect(a, b)
    if (phone) return { reason: 'phone-name', strength: 'strong', detail: phone }
  }

  if (name) {
    const emailsConflict = aEmails.size > 0 && bEmails.size > 0
    const phonesConflict = phonesOf(a).size > 0 && phonesOf(b).size > 0
    if (!emailsConflict && !phonesConflict) {
      return { reason: 'name', strength: 'weak', detail: name }
    }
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
    order: new Map(),
  }

  contacts.forEach((contact, i) => {
    index.order.set(contact, i)

    const uid = getUid(contact)
    if (uid) addTo(index.byUid, uid.toLowerCase(), contact)

    for (const email of emailsOf(contact)) addTo(index.byEmail, email, contact)

    for (const phone of phonesOf(contact)) {
      addTo(index.byPhone, phone, contact)
      if (phone.length >= 10) addTo(index.byPhoneTail, phone.slice(-10), contact)
    }

    for (const name of nameVariants(contact)) addTo(index.byName, name, contact)
  })

  return index
}

const REASON_RANK = { uid: 0, email: 1, 'phone-name': 2, name: 3 }

/**
 * Best match for one contact inside an index, or null.
 *
 * `exclude` lets a caller that needs one-to-one pairing (compareTwoFiles)
 * skip contacts that are already taken. The best remaining candidate wins,
 * so duplicate contacts in either file pair with duplicates in the other
 * instead of all collapsing onto the same contact.
 */
export function findMatch(contact, index, exclude = null) {
  const candidates = new Set()

  const uid = getUid(contact)
  if (uid) {
    for (const c of index.byUid.get(uid.toLowerCase()) ?? []) candidates.add(c)
  }

  for (const email of emailsOf(contact)) {
    for (const c of index.byEmail.get(email) ?? []) candidates.add(c)
  }

  for (const phone of phonesOf(contact)) {
    for (const c of index.byPhone.get(phone) ?? []) candidates.add(c)
    if (phone.length >= 10) {
      for (const c of index.byPhoneTail.get(phone.slice(-10)) ?? []) candidates.add(c)
    }
  }

  for (const name of nameVariants(contact)) {
    for (const c of index.byName.get(name) ?? []) candidates.add(c)
  }

  let best = null
  let bestRank = Infinity
  for (const candidate of candidates) {
    if (exclude?.has(candidate)) continue
    const result = matchContacts(contact, candidate)
    if (!result) continue
    const rank = REASON_RANK[result.reason]
    if (rank < bestRank || (rank === bestRank && index.order.get(candidate) < index.order.get(best.contact))) {
      best = { contact: candidate, ...result }
      bestRank = rank
    }
  }
  return best
}
