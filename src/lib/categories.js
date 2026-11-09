// categories.js
// Pure group-name logic for vCard CATEGORIES. This module deliberately does
// not parse or build raw vCard text: the parser owns line recognition and
// value unescaping, and the writer owns CATEGORIES serialization. Everything
// here works on ordinary contact objects and group-name arrays.
//
// CATEGORIES lines stay in contact.unknownLines so every other unmodeled
// property keeps its existing passthrough behavior.

import { isCategoriesLine, parseCategoriesLine } from './vcard-parser.js'
import { formatCategoriesLine } from './vcard-writer.js'

/** Trim, drop empties, and remove duplicates case-insensitively, keeping the
 * first spelling of each name. */
export function normalizeCategoryNames(names) {
  const out = []
  const seen = new Set()
  for (const raw of names ?? []) {
    const name = String(raw ?? '').trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

/** All group names carried by a contact, merged across every CATEGORIES line
 * and deduplicated case-insensitively (first spelling wins). */
export function getCategories(contact) {
  const names = []
  for (const line of contact?.unknownLines ?? []) {
    if (!isCategoriesLine(line)) continue
    names.push(...parseCategoriesLine(line))
  }
  return normalizeCategoryNames(names)
}

/** Return a copy of the contact with every CATEGORIES line removed and one
 * new CATEGORIES line appended. An empty list removes the property entirely
 * rather than leaving a blank line. */
export function setCategories(contact, names) {
  const list = normalizeCategoryNames(names)
  const unknownLines = (contact?.unknownLines ?? []).filter((line) => !isCategoriesLine(line))
  if (list.length > 0) unknownLines.push(formatCategoriesLine(list))
  return { ...contact, unknownLines }
}

/** Apply one batch mode to a current group list. Unknown modes leave the list
 * unchanged, which keeps callers from accidentally clearing data. */
export function combineCategories(current, mode, names) {
  const existing = normalizeCategoryNames(current)
  const incoming = normalizeCategoryNames(names)

  if (mode === 'add') {
    const seen = new Set(existing.map((name) => name.toLowerCase()))
    const out = [...existing]
    for (const name of incoming) {
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(name)
    }
    return out
  }

  if (mode === 'remove') {
    const remove = new Set(incoming.map((name) => name.toLowerCase()))
    return existing.filter((name) => !remove.has(name.toLowerCase()))
  }

  if (mode === 'replace') return incoming
  return existing
}

/** Case-insensitive set equality; order and duplicate spelling don't count as
 * a change, so such contacts can stay untouched (and unbadged). */
export function categoriesEqual(a, b) {
  const left = normalizeCategoryNames(a)
  const right = normalizeCategoryNames(b)
  if (left.length !== right.length) return false
  const rightKeys = new Set(right.map((name) => name.toLowerCase()))
  return left.every((name) => rightKeys.has(name.toLowerCase()))
}

/** Groups present in a file, with the number of contacts in each. Returned in
 * first-seen order; counts are per contact, not per CATEGORIES line. */
export function collectGroupCounts(contacts) {
  const groups = new Map()
  for (const contact of contacts ?? []) {
    for (const name of getCategories(contact)) {
      const key = name.toLowerCase()
      const existing = groups.get(key)
      if (existing) existing.count++
      else groups.set(key, { name, count: 1 })
    }
  }
  return [...groups.values()]
}
