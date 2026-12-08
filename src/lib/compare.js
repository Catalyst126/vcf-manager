// compare.js
// Pure comparison logic: no stores, no DOM. Two jobs:
//   1. compareForCleanup: which contacts in a target file also appear in one
//      or more reference files (used to create a cleaned copy).
//   2. compareTwoFiles + diffContacts: general contact-level comparison.

import { buildContactIndex, findMatch, getUid, normalizeEmail, normalizePhone, normalizeText } from './contact-identity.js'

export const MATCH_REASON_LABELS = {
  uid: 'Same UID',
  email: 'Same email',
  'phone-name': 'Same name and phone',
  name: 'Same name only',
}

/**
 * Compare a target file against any number of reference files.
 *
 * Every target contact is checked against every reference file. A contact is
 * removed when it has a strong match in at least one reference file, or when
 * includeWeak is true and it has only weak matches.
 */
export function compareForCleanup(targetFile, referenceFiles, options = {}) {
  const includeWeak = Boolean(options.includeWeak)
  const refs = referenceFiles.map((file) => ({
    file,
    index: buildContactIndex(file.contacts),
  }))

  const matchesByContactId = new Map()
  const referenceCounts = new Map(refs.map(({ file }) => [file.id, 0]))
  const strongRemove = []
  const weakOnly = []

  for (const contact of targetFile.contacts) {
    const matches = []
    for (const { file, index } of refs) {
      const match = findMatch(contact, index)
      if (!match) continue
      matches.push({
        fileId: file.id,
        fileName: file.name,
        contactId: match.contact.id,
        reason: match.reason,
        strength: match.strength,
        detail: match.detail,
      })
      referenceCounts.set(file.id, referenceCounts.get(file.id) + 1)
    }

    matchesByContactId.set(contact.id, matches)
    if (matches.some((m) => m.strength === 'strong')) strongRemove.push(contact)
    else if (matches.length > 0) weakOnly.push(contact)
  }

  const removed = includeWeak ? new Set([...strongRemove, ...weakOnly]) : new Set(strongRemove)
  const keep = targetFile.contacts.filter((c) => !removed.has(c))
  const remove = targetFile.contacts.filter((c) => removed.has(c))

  return {
    keep,
    remove,
    strongRemoveCount: strongRemove.length,
    weakRemoveCount: weakOnly.length,
    matchesByContactId,
    referenceCounts,
  }
}

/**
 * Pair every contact in A with its best match in B.
 *
 * Pairing is one-to-one: once a B contact is paired, it cannot be reused, so
 * duplicate contacts in one file line up with duplicates in the other instead
 * of inflating the match count. Comparisons never mutate either file.
 */
export function compareTwoFiles(fileA, fileB) {
  const index = buildContactIndex(fileB.contacts)
  const matchedA = new Map()
  const matchedB = new Set()

  function pair(a, match) {
    matchedA.set(a, { a, b: match.contact, reason: match.reason, strength: match.strength, detail: match.detail })
    matchedB.add(match.contact)
  }

  // Reserve exact UID matches before other records can consume their partner.
  for (const a of fileA.contacts) {
    const uid = getUid(a)
    const exact = uid && index.byUid.get(uid)?.find((candidate) => !matchedB.has(candidate))
    if (exact) pair(a, { contact: exact, reason: 'uid', strength: 'strong', detail: uid })
  }

  const weakCandidates = []
  for (const a of fileA.contacts) {
    if (matchedA.has(a)) continue
    const match = findMatch(a, index, matchedB)
    if (!match) continue
    if (match.strength === 'strong') pair(a, match)
    else weakCandidates.push(a)
  }
  for (const a of weakCandidates) {
    const match = findMatch(a, index, matchedB)
    if (match) pair(a, match)
  }

  const pairs = fileA.contacts.map((contact) => matchedA.get(contact)).filter(Boolean)
  return {
    pairs,
    onlyA: fileA.contacts.filter((c) => !matchedA.has(c)),
    onlyB: fileB.contacts.filter((c) => !matchedB.has(c)),
    weakCount: pairs.filter((p) => p.strength === 'weak').length,
  }
}

function clean(value) {
  return normalizeText(value)
}

function textRow(label, a, b) {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return { label, a: left, b: right, same: clean(left) === clean(right) }
}

function taggedKey(item, normalizeValue) {
  return `${clean(item?.type).toLowerCase()}|${normalizeValue(item?.value)}`
}

function taggedText(item) {
  const type = clean(item?.type)
  const value = String(item?.value ?? '')
  return type ? `${type} · ${value}` : value
}

function setRow(label, aItems, bItems, keyOf, textOf = taggedText) {
  const left = (aItems ?? []).map(textOf).join('\n')
  const right = (bItems ?? []).map(textOf).join('\n')
  const leftKeys = [...new Set((aItems ?? []).map(keyOf))].sort()
  const rightKeys = [...new Set((bItems ?? []).map(keyOf))].sort()
  return {
    label,
    a: left,
    b: right,
    same: JSON.stringify(leftKeys) === JSON.stringify(rightKeys),
  }
}

function namePartsLine(n) {
  if (!n) return ''
  return [
    ['Family', n.family],
    ['Given', n.given],
    ['Additional', n.additional],
    ['Prefix', n.prefix],
    ['Suffix', n.suffix],
  ]
    .filter(([, value]) => clean(value))
    .map(([label, value]) => `${label}: ${clean(value)}`)
    .join(' · ')
}

function addressKey(adr) {
  return [
    clean(adr?.type).toLowerCase(),
    clean(adr?.poBox),
    clean(adr?.ext),
    clean(adr?.street),
    clean(adr?.city),
    clean(adr?.region),
    clean(adr?.postalCode),
    clean(adr?.country),
  ].join('|')
}

function addressText(adr) {
  const parts = [adr?.poBox, adr?.ext, adr?.street, adr?.city, adr?.region, adr?.postalCode, adr?.country]
    .map((p) => clean(p))
    .filter(Boolean)
  const value = parts.join(', ')
  return adr?.type ? `${clean(adr.type)} · ${value}` : value
}

function customKey(item) {
  return `${clean(item?.key).toUpperCase()}|${clean(item?.value)}`
}

function customText(item) {
  return `${clean(item?.key)}: ${String(item?.value ?? '')}`
}

/**
 * Field-by-field rows for two contacts. Either side may be null, which
 * renders that column as missing (used for contacts only in one file).
 */
export function diffContacts(a, b) {
  const left = a ?? {}
  const right = b ?? {}

  const leftOther = (left.unknownLines ?? []).filter((l) => !/^uid[:;]/i.test(l)).map(clean).sort()
  const rightOther = (right.unknownLines ?? []).filter((l) => !/^uid[:;]/i.test(l)).map(clean).sort()

  return [
    textRow('Full name', left.fn, right.fn),
    textRow('Name parts', namePartsLine(left.n), namePartsLine(right.n)),
    textRow('Organization', left.org, right.org),
    textRow('Title', left.title, right.title),
    textRow('Nickname', left.nickname, right.nickname),
    textRow('Note', left.note, right.note),
    setRow('Phone', left.tel, right.tel, (t) => taggedKey(t, normalizePhone)),
    setRow('Email', left.email, right.email, (e) => taggedKey(e, normalizeEmail)),
    setRow('Address', left.adr, right.adr, addressKey, addressText),
    setRow('URL', left.url, right.url, (u) => taggedKey(u, clean)),
    setRow('Custom fields', left.custom, right.custom, customKey, customText),
    textRow('UID', getUid(left), getUid(right)),
    {
      label: 'Other properties',
      a: leftOther.join('\n'),
      b: rightOther.join('\n'),
      same: JSON.stringify(leftOther) === JSON.stringify(rightOther),
    },
  ]
}
