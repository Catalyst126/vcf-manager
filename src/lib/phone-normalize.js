// phone-normalize.js
// Pure phone-number cleanup for one contact's TEL values. The app has no
// network access, so this uses a small local country table instead of
// libphonenumber. Everything here is string-in/string-out and Node-testable.
//
// Safety rule: a value is only rewritten when every character is understood.
// Letters, extensions, pause/wait characters, service codes, short numbers,
// and numbers whose country cannot be determined are returned untouched.

import { COUNTRY_CALLING_CODES } from './data/country-calling-codes.js'

const COUNTRY_BY_ISO = new Map(
  COUNTRY_CALLING_CODES.map((country) => [country.iso.toUpperCase(), country])
)

const NO_COUNTRY = 'country cannot be determined'

// International access prefixes. Everything not listed here uses `00`.
const DEFAULT_IDD = '00'
const IDD_BY_ISO = new Map([['AU', '0011']])

// National significant-number lengths we are sure about. A country missing
// here still converts national numbers within a generic E.164 range, but is
// never accepted as the destination of an international access prefix.
const NATIONAL_LENGTHS = new Map([
  ['AR', [10, 11]],
  ['AU', [9, 9]],
  ['BR', [10, 11]],
  ['BY', [9, 9]],
  ['DE', [7, 11]],
  ['ES', [9, 9]],
  ['FR', [9, 9]],
  ['GB', [9, 10]],
  ['IN', [10, 10]],
  ['IT', [9, 11]],
  ['JP', [9, 10]],
  ['MY', [8, 10]],
  ['NO', [8, 8]],
  ['SG', [8, 8]],
  ['ST', [7, 7]],
])
const GENERIC_NATIONAL_LENGTHS = [7, 15]

function inRange(length, range) {
  return !!range && length >= range[0] && length <= range[1]
}

/** Country whose calling code is the longest prefix of `digits`, or null. */
function findCountryByCode(digits) {
  let match = null
  for (const country of COUNTRY_CALLING_CODES) {
    if (!digits.startsWith(country.code)) continue
    const longer = !match || country.code.length > match.code.length
    // Shared calling codes (44, 1, 7, ...) are equivalent for the length check;
    // prefer the entry whose national length is known.
    const betterKnown =
      match &&
      country.code.length === match.code.length &&
      NATIONAL_LENGTHS.has(country.iso) &&
      !NATIONAL_LENGTHS.has(match.iso)
    if (longer || betterKnown) match = country
  }
  return match
}

function skipped(value, reason) {
  return { status: 'skipped', result: value, reason }
}

/** True when the value carries an extension in any of the usual spellings. */
function hasExtension(text) {
  const lower = text.toLowerCase()
  if (lower.includes(';ext=')) return true
  // A bare "ext" or "x" only counts when digits follow it.
  if (/(?:^|[^A-Za-z])ext\.?\s*[0-9]/i.test(text)) return true
  if (/(?:^|[^A-Za-z])x\.?\s*[0-9]/i.test(text)) return true
  return false
}

function countDigits(text) {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 48 && code <= 57) count++
  }
  return count
}

function removeSeparators(text) {
  return text.replace(/[\s.\-()\[\]\u2010-\u2015\u2212]/g, '')
}

/** Country entry for an ISO code, or null. Case-insensitive and safe for
 * arbitrary file-content values such as "__proto__". */
export function findCountry(iso) {
  if (typeof iso !== 'string' || iso === '') return null
  return COUNTRY_BY_ISO.get(iso.toUpperCase()) ?? null
}

/** Display label used by the country picker: "+60 Malaysia". */
export function countryLabel(country) {
  return country ? `+${country.code} ${country.name}` : ''
}

/** Countries matching a free-text filter on name, ISO code, or calling code. */
export function filterCountries(query, limit = Infinity) {
  const needle = String(query ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\+/, '')
  const matches = needle
    ? COUNTRY_CALLING_CODES.filter(
        (country) =>
          country.name.toLowerCase().includes(needle) ||
          country.iso.toLowerCase().includes(needle) ||
          country.code.includes(needle)
      )
    : [...COUNTRY_CALLING_CODES]
  return matches.sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit)
}

/**
 * Clean and/or internationalize one phone value.
 *
 * Options:
 *   cleanSeparators: remove spaces, dots, dashes, brackets, NBSP.
 *   toInternational: rewrite a national number as +<calling code>...
 *   defaultIso: the country whose trunk prefix should be replaced.
 *
 * Returns { status: 'changed' | 'unchanged' | 'skipped', result, reason }.
 * On 'skipped', result is the original value, byte for byte.
 */
export function normalizePhone(value, options = {}) {
  const original = typeof value === 'string' ? value : value == null ? '' : String(value)
  const cleanSeparators = options.cleanSeparators === true
  const toInternational = options.toInternational === true
  const defaultCountry = findCountry(options.defaultIso)

  if (original.trim() === '') return skipped(original, 'empty value')
  if (!cleanSeparators && !toInternational) return { status: 'unchanged', result: original, reason: 'no option selected' }

  // A "tel:" prefix is URL syntax, not part of the number. Process what
  // follows and put the original prefix back.
  const telMatch = /^tel:/i.exec(original)
  const prefix = telMatch ? original.slice(0, 4) : ''
  const core = telMatch ? original.slice(4) : original

  if (core.trim() === '') return skipped(original, 'empty value')
  if (hasExtension(core)) return skipped(original, 'extension')
  if (core.includes(';') || core.includes(',')) return skipped(original, 'pause or wait character')
  if (core.includes('*') || core.includes('#')) return skipped(original, 'service or USSD code')
  if (/\p{L}/u.test(core)) return skipped(original, 'contains letters')
  if (countDigits(core) < 6) return skipped(original, 'too few digits')

  // A trunk zero inside brackets after a "+" cannot be dialled.
  const working = core.trim().startsWith('+') ? core.replace(/\(\s*0+\s*\)/g, '') : core
  const cleaned = removeSeparators(working)
  let body = cleaned
  let hasPlus = false
  if (body.startsWith('+')) {
    hasPlus = true
    body = body.slice(1)
  }
  if (body === '' || body.includes('+') || /[^0-9]/.test(body)) {
    return skipped(original, 'unrecognized format')
  }

  if (!toInternational) {
    const result = prefix + (hasPlus ? '+' : '') + body
    return result === original
      ? { status: 'unchanged', result, reason: 'already clean' }
      : { status: 'changed', result, reason: 'cleaned separators' }
  }

  // "+..." is already international; cleaning is all that is left to do.
  if (hasPlus) {
    const result = prefix + '+' + body
    return result === original
      ? { status: 'unchanged', result, reason: 'already international' }
      : { status: 'changed', result, reason: 'cleaned separators' }
  }

  // International access prefix: strip only the one that belongs to the
  // selected country, and only when the destination is known and plausible.
  const idd = defaultCountry ? IDD_BY_ISO.get(defaultCountry.iso) ?? DEFAULT_IDD : DEFAULT_IDD
  if (body.startsWith(idd) && body.length > idd.length + 3) {
    const rest = body.slice(idd.length)
    const destination = findCountryByCode(rest)
    if (!destination) return skipped(original, NO_COUNTRY)
    const length = rest.length - destination.code.length
    if (!inRange(length, NATIONAL_LENGTHS.get(destination.iso))) {
      return skipped(original, NO_COUNTRY)
    }
    return {
      status: 'changed',
      result: prefix + '+' + rest,
      reason: 'converted to international',
    }
  }

  if (!defaultCountry) return skipped(original, NO_COUNTRY)

  let national = body
  const iso = defaultCountry.iso
  const code = defaultCountry.code

  if (code === '1') {
    // NANP: 10 national digits, or 11 digits that already start with 1.
    if (body.length === 10) national = body
    else if (body.length === 11 && body.startsWith('1')) national = body.slice(1)
    else return skipped(original, NO_COUNTRY)
    return {
      status: 'changed',
      result: prefix + '+1' + national,
      reason: 'converted to international',
    }
  }

  // A trunkless number that already carries its calling code must not get a
  // second one. Only do this when the remaining digits match a known length.
  if (defaultCountry.trunk === '' && body.startsWith(code)) {
    const rest = body.slice(code.length)
    if (inRange(rest.length, NATIONAL_LENGTHS.get(iso))) {
      return {
        status: 'changed',
        result: prefix + '+' + body,
        reason: 'converted to international',
      }
    }
  }

  const nationalRange = NATIONAL_LENGTHS.get(iso) ?? GENERIC_NATIONAL_LENGTHS

  if (iso === 'AR') {
    if (!body.startsWith('0')) return skipped(original, NO_COUNTRY)
    national = body.slice(1)
    // Mobile numbers insert "15" after the area code and need the mobile "9".
    const mobile = /^(\d{2,4})15(\d{6,8})$/.exec(national)
    if (mobile) national = `9${mobile[1]}${mobile[2]}`
  } else if (iso === 'BR') {
    if (!body.startsWith('0')) return skipped(original, NO_COUNTRY)
    national = body.slice(1)
    // 0XX carrier selection leaves a two-digit carrier code before the area.
    if (national.length === 13 && national.startsWith('2')) national = national.slice(2)
  } else if (iso === 'BY') {
    if (!body.startsWith('8')) return skipped(original, NO_COUNTRY)
    national = body.slice(1)
    if (national.startsWith('0')) national = national.slice(1)
  } else if (iso === 'IT') {
    // Landlines keep the leading zero; mobiles have no trunk zero at all.
    if (body.startsWith('0')) national = body
    else if (/^3\d{8,9}$/.test(body)) national = body
    else return skipped(original, NO_COUNTRY)
  } else {
    if (defaultCountry.trunk === null) return skipped(original, NO_COUNTRY)
    if (defaultCountry.trunk !== '') {
      if (!body.startsWith(defaultCountry.trunk)) return skipped(original, NO_COUNTRY)
      national = defaultCountry.keepTrunk ? body : body.slice(defaultCountry.trunk.length)
    }
  }

  if (national === '' || !inRange(national.length, nationalRange)) {
    return skipped(original, NO_COUNTRY)
  }

  return {
    status: 'changed',
    result: prefix + '+' + code + national,
    reason: 'converted to international',
  }
}

/**
 * Plan the same rewrite for a list of contacts, without touching them.
 * replacements is a Map of contact id -> new tel array (only changed
 * contacts). Phone objects keep their id, type, and label; order is kept.
 */
export function buildPhonePlan(contacts, options = {}) {
  const replacements = new Map()
  const counts = { changed: 0, unchanged: 0, skipped: 0, contacts: 0 }
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    if (!contact || !Array.isArray(contact.tel) || contact.tel.length === 0) continue
    let contactChanged = false
    const tel = contact.tel.map((item) => {
      const result = normalizePhone(item?.value, options)
      if (result.status === 'changed') {
        counts.changed++
        contactChanged = true
        return { ...item, value: result.result }
      }
      if (result.status === 'skipped') counts.skipped++
      else counts.unchanged++
      return item
    })
    if (contactChanged) {
      replacements.set(contact.id, tel)
      counts.contacts++
    }
  }
  return { replacements, counts }
}

/**
 * Preview rows for the dialog. Only phones that would change become rows
 * (capped at `limit`); skipped phones are grouped by reason with examples.
 */
export function buildPhonePreview(contacts, options = {}, limit = 100) {
  const rows = []
  const skippedByReason = new Map()
  const counts = { changed: 0, unchanged: 0, skipped: 0, contacts: 0 }
  let total = 0

  for (const contact of Array.isArray(contacts) ? contacts : []) {
    if (!contact || !Array.isArray(contact.tel)) continue
    let contactChanged = false
    for (const item of contact.tel) {
      total++
      const result = normalizePhone(item?.value, options)
      if (result.status === 'changed') {
        counts.changed++
        contactChanged = true
        if (rows.length < limit) {
          rows.push({
            contactId: contact.id,
            contactName: contact.fn,
            before: item.value,
            after: result.result,
          })
        }
      } else if (result.status === 'skipped') {
        counts.skipped++
        if (!skippedByReason.has(result.reason)) {
          skippedByReason.set(result.reason, { reason: result.reason, count: 0, examples: [] })
        }
        const group = skippedByReason.get(result.reason)
        group.count++
        if (group.examples.length < 3) group.examples.push(item.value)
      } else {
        counts.unchanged++
      }
    }
    if (contactChanged) counts.contacts++
  }

  return {
    rows,
    total,
    counts,
    skipped: [...skippedByReason.values()].sort((a, b) => b.count - a.count),
  }
}

/** Apply-button text: "Apply (4 numbers in 2 contacts)". */
export function formatPhoneApplyLabel(counts) {
  const numbers = counts?.changed ?? 0
  const contacts = counts?.contacts ?? 0
  return `Apply (${numbers} number${numbers === 1 ? '' : 's'} in ${contacts} contact${contacts === 1 ? '' : 's'})`
}
