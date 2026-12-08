#!/usr/bin/env node
// Regression check for everything in src/lib that doesn't need a real
// browser: the parser, the writer, and the file-state store's data
// operations (copy/move/batch/selection/ask-flow). It also checks the built
// HTML and Vite configuration for the production security policy.
//
// Run after changing anything in src/lib/: `npm run verify`.
// Stubs FileReader/localStorage so file-state.js and settings.js — both
// written to be Node-testable on purpose — can run outside a browser.

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { get } from 'svelte/store'

// The download tests below stub global.URL, so keep the real constructor for
// turning import.meta.url into fixture paths.
const NodeURL = globalThis.URL

let pass = 0
let fail = 0
function check(label, actual, expected = true) {
  const ok = actual === expected
  console.log(`${ok ? '✓' : '✗ FAIL'} ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`)
  ok ? pass++ : fail++
}

// ---- stubs ----
class FakeFile {
  constructor(name, text, bytes = null) {
    this.name = name
    this.size = bytes ? bytes.byteLength : text.length
    this._text = text
    this._bytes = bytes
  }
}
global.FileReader = class {
  readAsText(file) {
    setTimeout(() => {
      this.result = file._text
      this.onload?.()
    }, 0)
  }
  readAsArrayBuffer(file) {
    setTimeout(() => {
      const bytes = file._bytes ?? new TextEncoder().encode(String(file._text ?? ''))
      this.result = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      this.onload?.()
    }, 0)
  }
}
const storageBacking = {}
global.localStorage = {
  getItem: (k) => (k in storageBacking ? storageBacking[k] : null),
  setItem: (k, v) => {
    storageBacking[k] = v
  },
}

function vcard(fn, extra = '') {
  return `BEGIN:VCARD\nVERSION:3.0\nFN:${fn}\nN:${fn};;;;\n${extra}END:VCARD\n`
}

function plainContact(over = {}) {
  return {
    id: 'c-test',
    sourceVersion: '3.0',
    fn: '',
    n: { family: '', given: '', additional: '', prefix: '', suffix: '' },
    org: '',
    title: '',
    nickname: '',
    note: '',
    tel: [],
    email: [],
    url: [],
    adr: [],
    custom: [],
    unknownLines: [],
    raw: '',
    ...over,
  }
}

function listKeys(contact, field) {
  if (field === 'tel') return (contact?.tel ?? []).map((item) => normalizePhone(item?.value)).filter(Boolean)
  if (field === 'email') return (contact?.email ?? []).map((item) => normalizeEmail(item?.value)).filter(Boolean)
  if (field === 'url') return (contact?.url ?? []).map((item) => normalizeText(item?.value)).filter(Boolean)
  if (field === 'adr') {
    return (contact?.adr ?? [])
      .map((adr) => {
        const parts = [adr?.poBox, adr?.ext, adr?.street, adr?.city, adr?.region, adr?.postalCode, adr?.country].map(
          (value) => normalizeText(value)
        )
        return parts.some(Boolean) ? parts.join('|').toLowerCase() : ''
      })
      .filter(Boolean)
  }
  if (field === 'custom') {
    return (contact?.custom ?? [])
      .map((item) => `${normalizeText(item?.key).toUpperCase()}|${normalizeText(item?.value)}`)
      .filter(Boolean)
  }
  return []
}

const {
  parseVCardFile,
  getPropertyName,
  parsePropertyLine,
  stripPropertyGroup,
  parsePropertyParameters,
  removePropertyParameter,
  setPropertyValue,
  MAX_VCARD_FILE_CHARS,
  MAX_PROPERTIES_PER_CARD,
} = await import('../src/lib/vcard-parser.js')
const { serializeVCardFile, formatAnniversaryLine } = await import('../src/lib/vcard-writer.js')
const {
  checkVcardText,
  decodeVcardBytes,
  summarizeCheck,
  checkBannerText,
  MAX_VISIBLE_ISSUES,
  MAX_CHECK_FILE_CHARS,
  MAX_CHECK_CARD_LINES,
} = await import('../src/lib/vcard-check.js')
const {
  checkExportedContacts,
  summarizeExportDifferences,
  MAX_VISIBLE_EXPORT_DIFFERENCES,
} = await import('../src/lib/export-check.js')
const {
  files,
  loadFiles,
  createNewFile,
  closeFile,
  updateContact,
  selection,
  toggleSelect,
  setManySelected,
  clearSelection,
  batchRemove,
  batchCopyToFile,
  batchMoveToFile,
  batchSetField,
  requestDrop,
  resolveDrop,
  pendingDrop,
  countMissingUid,
  addMissingUids,
  createFileFromContacts,
  setGroupsForSelected,
  mergeContacts,
  removeDuplicateCopies,
  mergeDuplicateGroups,
  isDirty,
  dirtyFiles,
  pendingClose,
  requestCloseFile,
  cancelClose,
  confirmClose,
  shouldWarnBeforeUnload,
  confirmExported,
  layoutMode,
  activeFileId,
  undo,
  redo,
  addGroupToUngrouped,
  removeMediaFields,
  removeVendorFieldsForContacts,
  convertVendorFieldsForContacts,
  normalizePhonesForContacts,
  MUTATING_OPERATIONS,
} = await import('../src/lib/file-state.js')
const history = await import('../src/lib/history.js')
const { exportOpenFile, exportSelectedContacts, buildFileExportPlan, buildSelectedExportPlan, downloadExportPlan } = await import('../src/lib/export-file.js')
const { settings, updateSetting } = await import('../src/lib/settings.js')
const { matchContacts, normalizeText, normalizePhone, normalizeEmail, getUid } = await import(
  '../src/lib/contact-identity.js'
)
const { compareForCleanup, compareTwoFiles, diffContacts } = await import('../src/lib/compare.js')
const { getCategories, setCategories } = await import('../src/lib/categories.js')
const {
  getBirthday,
  setBirthday,
  removeBirthday,
  getPhotoInfo,
  setPhoto,
  removePhoto,
  countMediaRemovals,
  detectImageType,
  isUploadImageType,
  isValidBirthdayValue,
  birthdayValueFromInput,
  getImageDimensions,
  MAX_DISPLAY_PHOTO_BYTES,
  MAX_UPLOAD_PHOTO_BYTES,
  MAX_PHOTO_BYTES,
  MAX_PHOTO_PIXELS,
} = await import('../src/lib/media-fields.js')
const {
  findDuplicateGroups,
  findMergeConflicts,
  buildMerge,
  isIdentical,
  defaultPrimaryId,
  countFilledFields,
  getIdenticalMergePlan,
  isBlankContact,
  NOTE_KEEP_BOTH,
} = await import('../src/lib/duplicates.js')
const {
  UNKNOWN_VENDOR,
  GROUP_PREFIX_ENTRY,
  detectVendor,
  scanVendorFields,
  vendorSelectionKeys,
  summarizeVendorSelection,
  removeVendorFields,
  removeUnusedGroupPrefixes,
} = await import('../src/lib/vendor-fields.js')
const {
  VENDOR_CONVERSION_RULES,
  scanConversions,
  convertVendorFields,
  defaultVendorConversionRuleIds,
  formatVendorConvertApplyLabel,
  resolveVendorConvertScope,
} = await import('../src/lib/vendor-convert.js')
const { COUNTRY_CALLING_CODES } = await import('../src/lib/data/country-calling-codes.js')
const {
  normalizePhone: normalizePhoneValue,
  findCountry,
  countryLabel,
  filterCountries,
  buildPhonePlan,
  buildPhonePreview,
  formatPhoneApplyLabel,
} = await import('../src/lib/phone-normalize.js')

console.log('\n== parser + writer ==')
{
  const src = `BEGIN:VCARD
VERSION:3.0
FN:Jane O'Brien-Doe
N:O'Brien-Doe;Jane;Q;Dr.;Jr.
ORG:Acme, Inc.
TEL;TYPE=CELL,PREF:555-1111
ADR;TYPE=HOME:;Suite 5;123 Main St, Apt 2;Springfield;IL;62704;USA
NOTE:Line one\\nLine two; with a comma, and a semicolon;
X-CUSTOM:value with a comma, and a semi;colon
BDAY:1990-01-01
END:VCARD
`
  const { contacts, warnings } = parseVCardFile(src)
  const out = serializeVCardFile(contacts)
  const { contacts: reparsed } = parseVCardFile(out)
  const c = contacts[0]
  const r = reparsed[0]

  check('emits VERSION:3.0', out.includes('VERSION:3.0'))
  check('never emits VERSION:2.1', !out.includes('VERSION:2.1'))
  check('TEL type forced to uppercase TYPE= param', out.includes('TEL;TYPE=CELL,PREF:555-1111'))
  check('ADR comma inside street round-trips', r.adr[0].street === '123 Main St, Apt 2')
  check('NOTE embedded \\n/,/; round-trips', r.note === c.note)
  check('custom X- field value round-trips', r.custom[0].value === c.custom[0].value)
  check('unmodeled BDAY preserved through export', out.includes('BDAY:1990-01-01'))
  check('unmodeled BDAY still there after reparse', r.unknownLines.some((l) => l.startsWith('BDAY')))

  const src21 = 'BEGIN:VCARD\nVERSION:2.1\nN:Smith;Bob;;;\nFN:Bob Smith\nTEL:555-9999\nEND:VCARD\n'
  const p21 = parseVCardFile(src21)
  check('a decoded 2.1 source has no import warnings', p21.warnings.length, 0)
  const out21 = serializeVCardFile(p21.contacts)
  check('2.1 source still exports as 3.0', out21.includes('VERSION:3.0') && !out21.includes('VERSION:2.1'))
  check('bare TEL (no TYPE) from 2.1 source is not silently dropped', out21.includes('TEL:555-9999'))

  const longNote = 'A'.repeat(200)
  const foldSrc = `BEGIN:VCARD\nVERSION:3.0\nFN:Long\nN:Long;;;;\nNOTE:${longNote}\nEND:VCARD\n`
  const foldOut = serializeVCardFile(parseVCardFile(foldSrc).contacts)
  const foldedLines = foldOut.split('\r\n').filter((l) => l.startsWith('NOTE:') || l.startsWith(' '))
  check('long NOTE gets folded into multiple lines', foldedLines.length > 1)
  check('folded continuation lines start with a space', foldedLines.slice(1).every((l) => l.startsWith(' ')))
  check('folded NOTE unfolds back to the exact original', parseVCardFile(foldOut).contacts[0].note === longNote)
}

console.log('\n== parser + writer: property groups and X-ABLabel ==')
{
  // Apple-style card: every property is prefixed with an itemN. group, and a
  // phone/email/address/URL is followed by its itemN.X-ABLabel line.
  const grouped = `BEGIN:VCARD
VERSION:3.0
FN:Grouped Name
N:Name;Grouped;;;
item1.TEL;type=pref:+1 555 0100
item1.X-ABLabel:_$!<Mobile>!$_
item2.EMAIL;type=INTERNET:grouped@example.com
item2.X-ABLabel:Home
item3.ADR;type=HOME:;;1 Main St;Springfield;IL;62704;USA
item3.X-ABLabel:Home
item4.URL:https://example.com/me
item4.X-ABLabel:Work
item5.X-ABDATE:2024-01-02
item5.X-ABLabel:Anniversary
END:VCARD
`
  const c = parseVCardFile(grouped).contacts[0]

  check('a property-group-prefixed TEL reaches contact.tel', c.tel.length, 1)
  check('the grouped TEL keeps its value', c.tel[0]?.value, '+1 555 0100')
  check('the grouped TEL keeps its type', c.tel[0]?.type, 'pref')
  check('item1.X-ABLabel becomes the TEL label', c.tel[0]?.label, '_$!<Mobile>!$_')
  check('a grouped EMAIL is linked to its X-ABLabel', c.email[0]?.label, 'Home')
  check('a grouped ADR is linked to its X-ABLabel', c.adr[0]?.label, 'Home')
  check('a grouped URL reaches contact.url', c.url[0]?.value, 'https://example.com/me')
  check('the grouped URL keeps its label', c.url[0]?.label, 'Work')
  check('grouped modeled properties are no longer unknown lines', c.unknownLines.length, 0)
  check(
    'an X-ABLabel with no modeled target stays a custom field',
    c.custom.some((x) => x.key === 'X-ABDATE'),
    true
  )

  const out = serializeVCardFile([c])
  check(
    'a labeled TEL is exported immediately followed by its group label',
    out.includes('item1.TEL;TYPE=PREF:+1 555 0100\r\nitem1.X-ABLabel:_$!<Mobile>!$_')
  )
  check(
    'labels with no modeled target keep their group',
    out.includes('item5.X-ABDATE:2024-01-02\r\nitem5.X-ABLabel:Anniversary')
  )

  const r = parseVCardFile(out).contacts[0]
  check('the label round-trips through export and reparse', r.tel[0]?.label, '_$!<Mobile>!$_')
  check('export does not duplicate the grouped TEL', r.tel.length, 1)

  // Two cards both using item1 for different properties, as a duplicate merge
  // would combine. Their labels must not end up in the same group.
  const a = parseVCardFile(vcard('A', 'item1.TEL;TYPE=CELL:555-0101\nitem1.X-ABLabel:Mobile\n')).contacts[0]
  const b = parseVCardFile(vcard('B', 'item1.EMAIL;TYPE=HOME:work@example.com\nitem1.X-ABLabel:Work\n')).contacts[0]
  const combinedOut = serializeVCardFile([{ ...a, email: b.email }])
  check(
    'items merged from two cards that both reused item1 get distinct groups',
    combinedOut.includes('item1.TEL;TYPE=CELL:555-0101\r\nitem1.X-ABLabel:Mobile') &&
      combinedOut.includes('item2.EMAIL;TYPE=HOME:work@example.com\r\nitem2.X-ABLabel:Work')
  )
}

console.log('\n== file-state: new file creation ==')
{
  const id1 = createNewFile()
  const id2 = createNewFile()
  const all = get(files)
  const f1 = all.find((f) => f.id === id1)
  const f2 = all.find((f) => f.id === id2)
  check('first new file is named untitled.vcf', f1.name === 'untitled.vcf')
  check('second new file avoids the name collision', f2.name === 'untitled-2.vcf')
  check('a new file starts with zero contacts', f2.contacts.length === 0)
}

console.log('\n== file-state: load / edit ==')
{
  const a = new FakeFile('a.vcf', vcard('Alice', 'X-KEEP:me\n'))
  await loadFiles([a])
  const fa = get(files).find((f) => f.name === 'a.vcf')
  const alice = fa.contacts[0]

  const draftEdit = { ...alice, org: 'New Org', edited: true }
  updateContact(fa.id, alice.id, draftEdit)
  const alice2 = get(files).find((f) => f.id === fa.id).contacts[0]
  check('edit applies the changed field', alice2.org === 'New Org')
  check('edit preserves an untouched custom field', alice2.custom[0]?.value === 'me')
}

console.log('\n== file-state: missing UID detection + repair ==')
{
  const noUid = new FakeFile('no-uid.vcf', [vcard('Uno'), vcard('Dos'), vcard('Tres')].join(''))
  await loadFiles([noUid])
  const fn = get(files).find((f) => f.name === 'no-uid.vcf')
  const rawBefore = fn.contacts.map((c) => c.raw)

  check('countMissingUid counts every card without a UID', countMissingUid(fn) === 3)
  const fixed = addMissingUids(fn.id)
  const fnAfter = get(files).find((f) => f.id === fn.id)
  check('addMissingUids returns the number fixed', fixed === 3)
  check('all cards now have a UID', countMissingUid(fnAfter) === 0)
  check('repair does not set the edited flag', fnAfter.contacts.every((c) => c.edited === undefined))
  check('repair leaves the raw snapshot unchanged', fnAfter.contacts.every((c, i) => c.raw === rawBefore[i]))

  const uidLines = fnAfter.contacts.map((c) => c.unknownLines.find((l) => /^uid:/i.test(l)))
  check('generated UIDs are unique', uidLines.every(Boolean) && new Set(uidLines).size === 3)

  const exported = serializeVCardFile(fnAfter.contacts)
  const reparsed = parseVCardFile(exported).contacts
  check('exported text has a UID on every card', reparsed.every((c) => c.unknownLines.some((l) => /^uid[:;]/i.test(l))))
  check('every generated UID survives the export', uidLines.every((u) => exported.includes(u)))

  const mixed = new FakeFile(
    'mixed-uid.vcf',
    [vcard('Missing One'), vcard('Kept', 'UID:keep-this-uid\n'), vcard('Missing Two')].join('')
  )
  const lower = new FakeFile('lowercase-uid.vcf', vcard('Lower', 'uid:lower-case-uid\n'))
  const param = new FakeFile('param-uid.vcf', vcard('Param', 'UID;VALUE=TEXT:param-uid\n'))
  await loadFiles([mixed, lower, param])

  const fm = get(files).find((f) => f.name === 'mixed-uid.vcf')
  const fl = get(files).find((f) => f.name === 'lowercase-uid.vcf')
  const fp = get(files).find((f) => f.name === 'param-uid.vcf')
  const keptBefore = fm.contacts.find((c) => c.fn === 'Kept')

  check('a card with an existing UID is not counted as missing', countMissingUid(fm) === 2)
  check('lowercase uid: counts as present', countMissingUid(fl) === 0)
  check('UID; with parameters counts as present', countMissingUid(fp) === 0)

  const mixedFixed = addMissingUids(fm.id)
  const fmAfter = get(files).find((f) => f.id === fm.id)
  const keptAfter = fmAfter.contacts.find((c) => c.fn === 'Kept')
  check('addMissingUids fixes only the cards that lack a UID', mixedFixed === 2 && countMissingUid(fmAfter) === 0)
  check(
    'a card with an existing UID is left untouched',
    keptAfter === keptBefore && keptAfter.unknownLines === keptBefore.unknownLines
  )
  check('existing UID value is unchanged', keptAfter.unknownLines.includes('UID:keep-this-uid'))
  check('addMissingUids is a no-op when every card has a UID', addMissingUids(fl.id) === 0)
}

console.log('\n== compare: contact matching ==')
{
  const contact = (fn, extra = '') => parseVCardFile(vcard(fn, extra)).contacts[0]

  const uidA = contact('UID A', 'UID:AbC-123\n')
  const uidB = contact('UID B', 'UID:abc-123\n')
  check('UIDs are compared exactly (vCard UID paths are case-sensitive)', matchContacts(uidA, uidB) === null)

  const groupedUidA = contact('Grouped UID', 'item1.UID:grouped-id\nEMAIL:grouped@example.com\n')
  const groupedUidB = contact('Grouped UID', 'item2.UID:other-grouped-id\nEMAIL:grouped@example.com\n')
  check('a grouped UID is visible to getUid', getUid(groupedUidA) === 'grouped-id')
  check('different grouped UIDs never match', matchContacts(groupedUidA, groupedUidB) === null)

  const diffUidA = contact('Same Email', 'UID:one\nEMAIL:same@example.com\n')
  const diffUidB = contact('Same Email', 'UID:two\nEMAIL:same@example.com\n')
  check('different UIDs never match, even with a shared email', matchContacts(diffUidA, diffUidB) === null)

  const emailA = contact('Email A', 'EMAIL:Same@Example.com\n')
  const emailB = contact('Email B', 'EMAIL:mailto:same@example.com\n')
  check('email match is case-insensitive and ignores mailto:', matchContacts(emailA, emailB)?.reason === 'email')

  const phoneA = contact('Phone Name', 'TEL;TYPE=CELL:+1 (555) 020-2020\n')
  const phoneB = contact('Phone Name', 'TEL:15550202020\n')
  check('phone match requires the name and ignores formatting', matchContacts(phoneA, phoneB)?.reason === 'phone-name')

  const phoneC = contact('Different Name', 'TEL:+1 (555) 020-2020\n')
  check('a shared phone with a different name does not match', matchContacts(phoneA, phoneC) === null)

  const nameA = contact('Same Name', 'EMAIL:one@example.com\n')
  const nameB = contact('Same Name', 'EMAIL:two@example.com\n')
  check('same name with different emails does not match', matchContacts(nameA, nameB) === null)

  const weakA = contact('Weak Name')
  const weakB = contact('Weak Name')
  const weak = matchContacts(weakA, weakB)
  check('same name with no identifiers is a weak match', weak?.reason === 'name' && weak?.strength === 'weak')

  const oneSidedA = contact('One Sided', 'EMAIL:one@example.com\n')
  const oneSidedB = contact('One Sided')
  check('a name-only match needs both sides to have no identifiers', matchContacts(oneSidedA, oneSidedB) === null)
  check(
    'DUP-9: opting into weak cleanup cannot remove a named contact based on a blank reference',
    compareForCleanup(
      { contacts: [oneSidedA] },
      [{ id: 'name-only-reference', contacts: [oneSidedB] }],
      { includeWeak: true }
    ).remove.length,
    0
  )

  const nConflictA = contact('Same Fn', '')
  nConflictA.n = { family: 'Alpha', given: 'One', additional: '', prefix: '', suffix: '' }
  const nConflictB = contact('Same Fn', '')
  nConflictB.n = { family: 'Beta', given: 'Two', additional: '', prefix: '', suffix: '' }
  check('a weak name match compares N parts as well as FN', matchContacts(nConflictA, nConflictB) === null)

  const shortPhoneA = contact('Short Phone', 'TEL:100\n')
  const shortPhoneB = contact('Short Phone', 'TEL:100\n')
  check('a short extension is not a strong phone match', matchContacts(shortPhoneA, shortPhoneB) === null)

  const intlA = contact('Intl Phone', 'TEL:+1 415 555 0199\n')
  const intlB = contact('Intl Phone', 'TEL:+44 415 555 0199\n')
  check('different country codes with the same last ten digits do not match', matchContacts(intlA, intlB) === null)
  const shortIntl = contact('Intl Phone', 'TEL;VALUE=uri:tel:+65-8123-4567\n')
  const longIntl = contact('Intl Phone', 'TEL:001 658 123 4567\n')
  check('DUP-10: explicitly international numbers cannot match by their tail', matchContacts(shortIntl, longIntl), null)
  check(
    'DUP-10: a national number still matches its international form',
    matchContacts(contact('Intl Phone', 'TEL:6581234567\n'), longIntl)?.reason,
    'phone-name'
  )
  check(
    'DUP-10: the same international number matches with different prefix notation',
    matchContacts(shortIntl, contact('Intl Phone', 'TEL:0065 8123 4567\n'))?.reason,
    'phone-name'
  )
}

console.log('\n== compare: clean up Alpha vs Beta vs Gamma ==')
{
  const alpha = new FakeFile(
    'compare-alpha.vcf',
    [
      vcard('Alice Original', 'EMAIL:alice@example.com\n'),
      vcard('Dan Original', 'TEL:+1 555 0101\n'),
      vcard('Bob Beta', 'EMAIL:bob@example.com\n'),
      vcard('Bea Beta', 'TEL:+1 555 0202\n'),
      vcard('Gina Gamma', 'UID:gina-1\n'),
      vcard('Gil Gamma', 'EMAIL:gil@example.com\n'),
    ].join('')
  )
  const beta = new FakeFile(
    'compare-beta.vcf',
    [vcard('Bob Beta', 'EMAIL:BOB@example.com\n'), vcard('Bea Beta', 'TEL:1 555 0202\n')].join('')
  )
  const gamma = new FakeFile(
    'compare-gamma.vcf',
    [vcard('Gina Gamma', 'UID:gina-1\n'), vcard('Gil Gamma', 'EMAIL:gil@example.com\n')].join('')
  )
  await loadFiles([alpha, beta, gamma])

  const fa = get(files).find((f) => f.name === 'compare-alpha.vcf')
  const fb = get(files).find((f) => f.name === 'compare-beta.vcf')
  const fg = get(files).find((f) => f.name === 'compare-gamma.vcf')

  const byBeta = compareForCleanup(fa, [fb])
  check(
    'removing Beta keeps the originals and the Gamma copies',
    byBeta.keep.map((c) => c.fn).sort().join('|') === 'Alice Original|Dan Original|Gil Gamma|Gina Gamma'
  )
  check('removing Beta removes exactly the two Beta copies', byBeta.remove.map((c) => c.fn).sort().join('|') === 'Bea Beta|Bob Beta')
  check('each reference file reports its match count', byBeta.referenceCounts.get(fb.id) === 2)
  check(
    'removal reasons are accurate',
    byBeta.remove.map((c) => byBeta.matchesByContactId.get(c.id)[0].reason).sort().join(',') === 'email,phone-name'
  )

  const byBoth = compareForCleanup(fa, [fb, fg])
  check('removing Beta and Gamma keeps only the originals', byBoth.keep.map((c) => c.fn).sort().join('|') === 'Alice Original|Dan Original')
  check('removing Beta and Gamma removes four copies', byBoth.remove.length === 4)

  const weakAlpha = new FakeFile('compare-weak-alpha.vcf', vcard('Sam Same'))
  const weakBeta = new FakeFile('compare-weak-beta.vcf', vcard('Sam Same'))
  await loadFiles([weakAlpha, weakBeta])
  const fwa = get(files).find((f) => f.name === 'compare-weak-alpha.vcf')
  const fwb = get(files).find((f) => f.name === 'compare-weak-beta.vcf')
  const weakByDefault = compareForCleanup(fwa, [fwb])
  check('name-only matches are not removed by default', weakByDefault.remove.length === 0 && weakByDefault.weakRemoveCount === 1)
  const weakIncluded = compareForCleanup(fwa, [fwb], { includeWeak: true })
  check('name-only matches can be opted in', weakIncluded.remove.length === 1)

  const alphaBefore = get(files).find((f) => f.id === fa.id).contacts.length
  const cleaned = createFileFromContacts('compare-alpha (cleaned).vcf', byBeta.keep)
  check('cleaned file has the kept contacts', cleaned.contacts.length === 4)
  check(
    'cleaned file contacts get fresh ids',
    cleaned.contacts.every((c) => !fa.contacts.some((original) => original.id === c.id))
  )
  check('cleaned file keeps the requested name', cleaned.name === 'compare-alpha (cleaned).vcf')
  check('original Alpha is unchanged', get(files).find((f) => f.id === fa.id).contacts.length === alphaBefore)
  const cleaned2 = createFileFromContacts('compare-alpha (cleaned).vcf', byBeta.keep)
  check('cleaned file names avoid collisions', cleaned2.name === 'compare-alpha (cleaned) 2.vcf')

  const twoFiles = compareTwoFiles(fa, fb)
  check('compareTwoFiles pairs the two Beta contacts', twoFiles.pairs.length === 2)
  check('compareTwoFiles reports four Alpha-only contacts', twoFiles.onlyA.length === 4)
  check('compareTwoFiles reports no Beta-only contacts', twoFiles.onlyB.length === 0)
}

console.log('\n== compare: contact-level field diffs ==')
{
  const make = (over = {}) => ({
    fn: 'Jane Doe',
    n: { family: 'Doe', given: 'Jane', additional: '', prefix: '', suffix: '' },
    org: '',
    title: '',
    nickname: '',
    note: '',
    tel: [],
    email: [],
    url: [],
    adr: [],
    custom: [],
    unknownLines: [],
    ...over,
  })
  const row = (rows, label) => rows.find((r) => r.label === label)

  const jane = make()
  const identical = diffContacts(jane, make())
  check('identical contacts produce no differences', identical.every((r) => r.same))
  check('identical contacts still report every field', identical.length === 13)

  const changed = diffContacts(jane, make({ org: 'Other Co', title: 'Director', note: 'Met at a conference' }))
  check('changed organization is highlighted', row(changed, 'Organization').same === false)
  check('changed title is highlighted', row(changed, 'Title').same === false)
  check('changed note is highlighted', row(changed, 'Note').same === false)
  check('unchanged full name stays equal', row(changed, 'Full name').same === true)
  check('exactly the changed text fields differ', changed.filter((r) => !r.same).length === 3)

  const reorderedA = make({
    tel: [
      { type: 'CELL', value: '+1 555 111 2222' },
      { type: 'HOME', value: '+1 555 333 4444' },
    ],
    email: [
      { type: 'WORK', value: 'jane@example.com' },
      { type: 'HOME', value: 'jane@example.net' },
    ],
  })
  const reorderedB = make({
    tel: [
      { type: 'HOME', value: '+1 555 333 4444' },
      { type: 'CELL', value: '+1 555 111 2222' },
    ],
    email: [
      { type: 'HOME', value: 'jane@example.net' },
      { type: 'WORK', value: 'jane@example.com' },
    ],
  })
  const reordered = diffContacts(reorderedA, reorderedB)
  check('reordered phone values are not a difference', row(reordered, 'Phone').same)
  check('reordered email values are not a difference', row(reordered, 'Email').same)
  check('reordered values keep their original display order', row(reordered, 'Phone').a.startsWith('CELL'))

  const addedEmail = diffContacts(jane, make({ email: [{ type: 'WORK', value: 'jane@example.com' }] }))
  check('an added email is highlighted', row(addedEmail, 'Email').same === false)

  const oneSided = diffContacts(jane, null)
  check('a one-sided diff marks differences', oneSided.some((r) => !r.same))
  check('a missing contact renders its values as empty', row(oneSided, 'Full name').b === '')

  const noName = make({ n: { family: '', given: '', additional: '', prefix: '', suffix: '' } })
  check('an empty name-parts row stays empty', row(diffContacts(noName, noName), 'Name parts').a === '')
  check(
    'name parts are labelled so gaps are unambiguous',
    row(diffContacts(jane, jane), 'Name parts').a === 'Family: Doe · Given: Jane'
  )
}

console.log('\n== compare: one-to-one pairing ==')
{
  const fileWith = (name, text) => ({ id: name, name, contacts: parseVCardFile(text).contacts })

  const twoA = fileWith(
    'two-a.vcf',
    vcard('Same Person', 'EMAIL:same@example.com\n') + vcard('Same Person', 'EMAIL:same@example.com\n')
  )
  const oneB = fileWith('one-b.vcf', vcard('Same Person', 'EMAIL:same@example.com\n'))
  const beforeA = JSON.stringify(twoA)
  const beforeB = JSON.stringify(oneB)

  const result = compareTwoFiles(twoA, oneB)
  check('duplicate A contacts pair one-to-one', result.pairs.length === 1)
  check('the unpaired duplicate is reported as only-A', result.onlyA.length === 1)
  check('the single B contact is not paired twice', result.onlyB.length === 0)
  check('compareTwoFiles leaves file A untouched', JSON.stringify(twoA) === beforeA)
  check('compareTwoFiles leaves file B untouched', JSON.stringify(oneB) === beforeB)

  const oneA = fileWith('one-a.vcf', vcard('Same Person', 'EMAIL:same@example.com\n'))
  const twoB = fileWith(
    'two-b.vcf',
    vcard('Same Person', 'EMAIL:same@example.com\n') + vcard('Same Person', 'EMAIL:same@example.com\n')
  )
  const reverse = compareTwoFiles(oneA, twoB)
  check('one-to-one pairing also holds when B has duplicates', reverse.pairs.length === 1 && reverse.onlyB.length === 1)

  const weak = compareTwoFiles(fileWith('weak-a.vcf', vcard('Only Name')), fileWith('weak-b.vcf', vcard('Only Name')))
  check('name-only pairs are counted as weak', weak.pairs.length === 1 && weak.weakCount === 1)
}

console.log('\n== file-state: copy / move / batch / selection ==')
{
  const b = new FakeFile('b.vcf', [vcard('Bob'), vcard('Carol'), vcard('Dave')].join(''))
  const e = new FakeFile('e.vcf', vcard('Eve'))
  await loadFiles([b])
  await loadFiles([e])
  const fb = get(files).find((f) => f.name === 'b.vcf')
  const fe = get(files).find((f) => f.name === 'e.vcf')
  const [bob, carol, dave] = fb.contacts

  toggleSelect(fb.id, bob.id)
  toggleSelect(fb.id, carol.id)
  check('selection tracks two toggled contacts', get(selection).get(fb.id)?.size === 2)
  setManySelected(fb.id, [dave.id], true)
  check('setManySelected adds without clearing existing', get(selection).get(fb.id)?.size === 3)
  setManySelected(fb.id, [dave.id], false)
  check('setManySelected can remove just one', get(selection).get(fb.id)?.size === 2)

  batchSetField(fb.id, [bob.id, carol.id], 'org', 'Acme')
  const fbAfterEdit = get(files).find((f) => f.id === fb.id)
  check('batchSetField hits selected contacts', fbAfterEdit.contacts.find((c) => c.id === bob.id).org === 'Acme')
  check('batchSetField leaves unselected contacts alone', fbAfterEdit.contacts.find((c) => c.id === dave.id).org === '')

  const newIds = batchCopyToFile(fb.id, [bob.id, carol.id], fe.id)
  const fbAfterCopy = get(files).find((f) => f.id === fb.id)
  const feAfterCopy = get(files).find((f) => f.id === fe.id)
  check('batchCopyToFile leaves the source count unchanged', fbAfterCopy.contacts.length === 3)
  check('batchCopyToFile adds to the target', feAfterCopy.contacts.length === 3)
  check('batchCopyToFile assigns fresh ids', newIds.every((id) => id !== bob.id && id !== carol.id))

  batchRemove(fb.id, [dave.id])
  check('batchRemove drops the given id', get(files).find((f) => f.id === fb.id).contacts.length === 2)

  clearSelection(fb.id)
  const movedIds = batchMoveToFile(fb.id, [bob.id, carol.id], fe.id)
  check('batchMoveToFile empties the source', get(files).find((f) => f.id === fb.id).contacts.length === 0)
  check('batchMoveToFile keeps the same ids', movedIds.includes(bob.id) && movedIds.includes(carol.id))

  const g = new FakeFile('g.vcf', [vcard('Fay'), vcard('Gus')].join(''))
  await loadFiles([g])
  const fg = get(files).find((f) => f.name === 'g.vcf')
  requestDrop(
    fg.id,
    fg.contacts.map((c) => c.id),
    fb.id
  )
  check('requestDrop sets a bulk label for a multi-contact drop', get(pendingDrop)?.contactLabel === '2 contacts')
  resolveDrop('move')
  check('resolveDrop(move) empties the source', get(files).find((f) => f.id === fg.id).contacts.length === 0)
  check('resolveDrop(move) fills the target', get(files).find((f) => f.id === fb.id).contacts.length === 2)
  check('resolveDrop clears the source selection', (get(selection).get(fg.id)?.size ?? 0) === 0)

  toggleSelect(fg.id, 'anything') // fg is now empty but still open; exercise closeFile's cleanup
  closeFile(fg.id)
  check('closeFile removes the file', !get(files).some((f) => f.id === fg.id))
  check('closeFile drops that file\'s selection entry', !get(selection).has(fg.id))
}

console.log('\n== groups: CATEGORIES helpers ==')
{
  const contactWith = (extra) => parseVCardFile(vcard('Groups', extra)).contacts[0]

  const basic = contactWith('CATEGORIES:myContacts,Family\n')
  check('parses comma-separated CATEGORIES', getCategories(basic).join('|') === 'myContacts|Family')

  const prefixed = contactWith('item1.CATEGORIES:Work\n')
  check('parses a property-group-prefixed CATEGORIES line', getCategories(prefixed).join('|') === 'Work')

  const withParams = contactWith('CATEGORIES;TYPE=foo:Work,Home\n')
  check('parses CATEGORIES with parameters', getCategories(withParams).join('|') === 'Work|Home')

  const lower = contactWith('categories:Work\n')
  check('matches the CATEGORIES property name case-insensitively', getCategories(lower).join('|') === 'Work')

  const escaped = contactWith('CATEGORIES:Family\\, Friends,Work\n')
  check('unescapes a literal comma in a group name', getCategories(escaped).join('|') === 'Family, Friends|Work')

  const duplicate = contactWith('CATEGORIES:Family,family,FAMILY,Work,FAMILY\n')
  check(
    'deduplicates groups case-insensitively, keeping the first spelling',
    getCategories(duplicate).join('|') === 'Family|Work'
  )

  const merged = contactWith('CATEGORIES:Alpha,beta\nCATEGORIES:BETA,Gamma\n')
  check('merges multiple CATEGORIES lines', getCategories(merged).join('|') === 'Alpha|beta|Gamma')

  const rich = contactWith('CATEGORIES:Old\nBDAY:1990-01-01\nUID:uid-groups\n')
  const rewritten = setCategories(rich, ['A, B', 'C'])
  check('setCategories escapes a literal comma', rewritten.unknownLines.includes('CATEGORIES:A\\, B,C'))
  check(
    'setCategories removes the old CATEGORIES line and writes exactly one',
    rewritten.unknownLines.filter((l) => /^CATEGORIES:/i.test(l)).length === 1
  )
  check(
    'setCategories preserves other unknown lines',
    rewritten.unknownLines.includes('BDAY:1990-01-01') && rewritten.unknownLines.includes('UID:uid-groups')
  )
  check('setCategories does not mutate the original contact', rich.unknownLines.includes('CATEGORIES:Old'))

  const removed = setCategories(rich, [])
  check(
    'setCategories with no names removes the CATEGORIES line',
    !removed.unknownLines.some((l) => /^CATEGORIES:/i.test(l))
  )
  check('an empty group list leaves no blank CATEGORIES line', !removed.unknownLines.includes('CATEGORIES:'))

  const exported = serializeVCardFile([rewritten])
  const reparsed = parseVCardFile(exported).contacts[0]
  check('CATEGORIES survives export and re-parse', getCategories(reparsed).join('|') === 'A, B|C')
  check('a groups export is still vCard 3.0', exported.includes('VERSION:3.0') && !exported.includes('VERSION:2.1'))
  check(
    'other unknown lines survive a group export',
    reparsed.unknownLines.some((l) => l.startsWith('BDAY')) && reparsed.unknownLines.some((l) => l.startsWith('UID'))
  )
}

console.log('\n== groups: batch setGroupsForSelected ==')
{
  const source = [
    vcard('Alpha Contact', 'CATEGORIES:Alpha\nBDAY:1990-01-01\n'),
    vcard('Beta Contact', 'CATEGORIES:Beta\n'),
    vcard('No Group Contact'),
  ].join('')
  await loadFiles([new FakeFile('groups-batch.vcf', source)])
  const file = get(files).find((f) => f.name === 'groups-batch.vcf')
  const [alpha, beta, none] = file.contacts
  const rawBefore = file.contacts.map((c) => c.raw)
  const current = () => get(files).find((f) => f.id === file.id)
  const find = (id) => current().contacts.find((c) => c.id === id)

  let changed = setGroupsForSelected(file.id, [alpha.id, beta.id], 'add', ['Shared'])
  check('add reports how many contacts changed', changed === 2)
  check('add unions groups', getCategories(find(alpha.id)).join('|') === 'Alpha|Shared')
  check('add keeps existing groups on every contact', getCategories(find(beta.id)).join('|') === 'Beta|Shared')
  check('add marks changed contacts edited', find(alpha.id).edited === true && find(beta.id).edited === true)
  check('add leaves unselected contacts untouched', find(none.id) === none && find(none.id).edited === undefined)
  check('add does not rewrite any raw snapshot', current().contacts.every((c, i) => c.raw === rawBefore[i]))
  check('add preserves other unknown lines', find(alpha.id).unknownLines.includes('BDAY:1990-01-01'))

  const alphaBeforeNoop = find(alpha.id)
  changed = setGroupsForSelected(file.id, [alpha.id], 'add', ['shared'])
  check('adding an existing group in different case changes nothing', changed === 0 && find(alpha.id) === alphaBeforeNoop)

  changed = setGroupsForSelected(file.id, [alpha.id, beta.id], 'remove', ['Shared'])
  check('remove reports how many contacts changed', changed === 2)
  check('remove subtracts only the requested group', getCategories(find(alpha.id)).join('|') === 'Alpha')
  check('remove keeps the other groups', getCategories(find(beta.id)).join('|') === 'Beta')

  const betaBeforeNoop = find(beta.id)
  changed = setGroupsForSelected(file.id, [beta.id], 'remove', ['Missing'])
  check('removing an absent group changes nothing', changed === 0 && find(beta.id) === betaBeforeNoop)

  changed = setGroupsForSelected(file.id, [alpha.id, none.id], 'replace', ['New', 'new', 'Other'])
  check('replace reports how many contacts changed', changed === 2)
  check('replace overwrites the group list', getCategories(find(alpha.id)).join('|') === 'New|Other')
  check('replace adds groups to a previously ungrouped contact', getCategories(find(none.id)).join('|') === 'New|Other')

  const noneBeforeNoop = find(none.id)
  changed = setGroupsForSelected(file.id, [none.id], 'replace', ['other', 'NEW'])
  check(
    'replace with the same set in different case changes nothing',
    changed === 0 && find(none.id) === noneBeforeNoop
  )

  changed = setGroupsForSelected(file.id, [alpha.id], 'replace', [])
  check('replace with no names removes the CATEGORIES line', !find(alpha.id).unknownLines.some((l) => /^CATEGORIES:/i.test(l)))
  check('replace with no names reports the change', changed === 1)
  check('removing all groups still marks the contact edited', find(alpha.id).edited === true)
  check('no blank CATEGORIES line is left behind', !find(alpha.id).unknownLines.includes('CATEGORIES:'))
}

console.log('\n== groups: 11 without groups, 200 with groups ==')
{
  const cards = []
  for (let i = 0; i < 11; i++) cards.push(vcard(`Ungrouped ${i}`))
  for (let i = 0; i < 200; i++) cards.push(vcard(`Grouped ${i}`, 'CATEGORIES:Existing\n'))

  await loadFiles([new FakeFile('groups-many.vcf', cards.join(''))])
  const file = get(files).find((f) => f.name === 'groups-many.vcf')
  const ungrouped = file.contacts.filter((c) => getCategories(c).length === 0)
  const grouped = file.contacts.filter((c) => getCategories(c).length > 0)
  const groupedBefore = new Map(grouped.map((c) => [c.id, c]))

  check('the fixture has 11 contacts without groups', ungrouped.length === 11)
  check('the fixture has 200 contacts with groups', grouped.length === 200)

  const changed = setGroupsForSelected(file.id, ungrouped.map((c) => c.id), 'add', ['NewGroup'])
  const after = get(files).find((f) => f.id === file.id)
  const afterById = new Map(after.contacts.map((c) => [c.id, c]))

  check('the ungrouped-only operation changes exactly 11 contacts', changed === 11)
  check(
    'all 200 already-grouped contacts keep the same object',
    grouped.every((c) => afterById.get(c.id) === groupedBefore.get(c.id))
  )
  check(
    'the 200 already-grouped contacts keep only their existing group',
    grouped.every((c) => getCategories(afterById.get(c.id)).join('|') === 'Existing')
  )
  check('the 11 changed contacts got the new group', ungrouped.every((c) => getCategories(afterById.get(c.id)).includes('NewGroup')))
  check('every contact in the file now belongs to at least one group', after.contacts.every((c) => getCategories(c).length > 0))
}

console.log('\n== duplicates: fixture cases ==')
{
  const text = readFileSync(new URL('../examples/duplicates.vcf', import.meta.url), 'utf8')
  const contacts = parseVCardFile(text).contacts
  check('duplicates fixture has at least 10 cards', contacts.length >= 10)

  const groups = findDuplicateGroups(contacts)
  check('duplicates fixture finds five default groups', groups.length === 5)

  const exact = groups.find((group) => group.contacts.length === 2 && group.contacts.every((c) => getUid(c) === 'dup-exact-1'))
  check('exact duplicates are grouped by UID', Boolean(exact) && exact.reasons.includes('uid'))
  check('exact duplicates are identical', exact?.identical === true)
  check('exact duplicate group is not chained', exact?.chained === false)

  const emailGroup = groups.find(
    (group) =>
      group.contacts.length === 2 &&
      group.contacts.every((c) => c.email.some((entry) => entry.value === 'shared.email@example.com'))
  )
  check('same email with different names is grouped', Boolean(emailGroup) && emailGroup.reasons.includes('email'))
  check('same email group is not identical', emailGroup?.identical === false)

  const phoneGroup = groups.find((group) => group.contacts.length === 2 && group.contacts.every((c) => c.fn === 'Phone Pair'))
  check('same name and phone is grouped', Boolean(phoneGroup) && phoneGroup.reasons.includes('phone-name'))

  const nameOnlyContacts = contacts.filter((c) => c.fn === 'Name Only')
  check('fixture has a name-only pair', nameOnlyContacts.length === 2)
  check(
    'name-only pair is not a default group',
    !groups.some((group) => group.contacts.some((c) => nameOnlyContacts.includes(c)))
  )
  const withNames = findDuplicateGroups(contacts, { matchNameOnly: true })
  check(
    'name-only pair appears when opted in',
    withNames.some((group) => group.contacts.length === 2 && group.contacts.every((c) => c.fn === 'Name Only'))
  )

  const diffA = contacts.find((c) => getUid(c) === 'dup-diff-uid-1')
  const diffB = contacts.find((c) => getUid(c) === 'dup-diff-uid-2')
  check(
    'different UIDs never group, even with a shared email',
    Boolean(diffA && diffB) && !groups.some((group) => group.contacts.includes(diffA) && group.contacts.includes(diffB))
  )
  check('matchContacts itself returns null for different UIDs', matchContacts(diffA, diffB) === null)

  const emptyContacts = contacts.filter((c) => c.custom.some((item) => item.value === 'empty-name'))
  check('fixture has two empty-name cards', emptyContacts.length === 2)
  check('empty-name cards are treated as blank', emptyContacts.every((c) => isBlankContact(c)))
  check(
    'empty-name cards never group',
    !groups.some((group) => group.contacts.some((c) => emptyContacts.includes(c)))
  )

  const noteGroup = groups.find((group) => group.contacts.length === 2 && group.contacts.every((c) => c.fn === 'Note Conflict'))
  check('conflicting notes group is found', Boolean(noteGroup))
  const noteConflict = findMergeConflicts(noteGroup.contacts, noteGroup.primaryId).find((conflict) => conflict.field === 'note')
  check('conflicting notes are reported', Boolean(noteConflict) && noteConflict.options.length === 2)
  check('conflicting notes default to the primary value', noteConflict?.defaultContactId === noteGroup.primaryId)

  const chain = groups.find((group) => group.contacts.length === 3 && group.contacts.every((c) => c.fn.startsWith('Chain ')))
  check('chained group is found', Boolean(chain))
  check('chained group is marked chained', chain?.chained === true)
}

console.log('\n== duplicates: identity and default primary ==')
{
  const make = (over = {}) =>
    plainContact({
      id: 'a',
      fn: 'Jane Doe',
      n: { family: 'Doe', given: 'Jane', additional: '', prefix: '', suffix: '' },
      tel: [
        { id: 't1', type: 'CELL', value: '+1 555 111 2222' },
        { id: 't2', type: 'HOME', value: '+1 555 333 4444' },
      ],
      email: [
        { id: 'e1', type: 'WORK', value: 'jane@example.com' },
        { id: 'e2', type: 'HOME', value: 'jane@example.net' },
      ],
      url: [
        { id: 'u1', type: 'WORK', value: 'https://acme.example/jane' },
        { id: 'u2', type: 'HOME', value: 'https://home.example/jane' },
      ],
      adr: [
        {
          id: 'a1',
          type: 'HOME',
          poBox: '',
          ext: '',
          street: '1 Main St',
          city: 'Springfield',
          region: 'IL',
          postalCode: '62704',
          country: 'USA',
          display: '1 Main St',
        },
        {
          id: 'a2',
          type: 'WORK',
          poBox: '',
          ext: '',
          street: '2 Work St',
          city: 'Springfield',
          region: 'IL',
          postalCode: '62704',
          country: 'USA',
          display: '2 Work St',
        },
      ],
      ...over,
    })

  const base = make()
  const reordered = make({
    id: 'b',
    edited: true,
    raw: 'different raw',
    tel: [...base.tel].reverse(),
    email: [...base.email].reverse(),
    url: [...base.url].reverse(),
    adr: [...base.adr].reverse(),
  })
  check('isIdentical ignores reordered phones/emails/URLs/addresses', isIdentical(base, reordered) === true)
  check('isIdentical ignores reordered custom fields', isIdentical(
    make({ custom: [{ id: 'x1', key: 'X-A', value: 'one' }, { id: 'x2', key: 'X-B', value: 'two' }] }),
    make({ custom: [{ id: 'x3', key: 'X-B', value: 'two' }, { id: 'x4', key: 'X-A', value: 'one' }] })
  ) === true)
  check('isIdentical ignores id, edited and raw', isIdentical(base, { ...reordered, id: 'other', edited: true, raw: 'x' }) === true)
  check(
    'isIdentical detects a changed phone',
    isIdentical(base, make({ tel: [{ id: 't1', type: 'CELL', value: '+1 555 999 0000' }] })) === false
  )
  check(
    'isIdentical detects a changed custom field',
    isIdentical(base, make({ custom: [{ id: 'x', key: 'X-A', value: 'one' }] })) === false
  )
  check('isIdentical rejects missing contacts', isIdentical(null, base) === false)

  const sparse = plainContact({ id: 'sparse', fn: 'Sparse' })
  const rich = plainContact({
    id: 'rich',
    fn: 'Rich',
    org: 'Acme',
    email: [{ id: 'e', type: 'WORK', value: 'rich@example.com' }],
    tel: [{ id: 't', type: 'CELL', value: '+1 555 0000' }],
  })
  check('countFilledFields counts more data as more filled', countFilledFields(rich) > countFilledFields(sparse))
  check('defaultPrimaryId picks the most filled contact', defaultPrimaryId([sparse, rich]) === 'rich')
  check(
    'defaultPrimaryId breaks ties by the lowest contact id',
    defaultPrimaryId([plainContact({ id: 'sparse-2', fn: 'Sparse' }), sparse]) === 'sparse'
  )
}

console.log('\n== duplicates: merge rules ==')
{
  const contacts = parseVCardFile(readFileSync(new URL('../examples/duplicates.vcf', import.meta.url), 'utf8')).contacts
  const groups = findDuplicateGroups(contacts)
  const emailGroup = groups.find(
    (group) =>
      group.contacts.length === 2 &&
      group.contacts.every((c) => c.email.some((entry) => entry.value === 'shared.email@example.com'))
  )
  const emailOne = emailGroup.contacts.find((c) => c.fn === 'Email One')
  const merged = buildMerge(emailGroup.contacts, emailOne.id, {})

  check('merge keeps the primary id', merged.id === emailOne.id)
  check('merge marks the result edited', merged.edited === true)
  check('merge keeps the primary raw snapshot', merged.raw === emailOne.raw)
  check('merge keeps the primary full name', merged.fn === 'Email One')
  check('merge unions both phones', merged.tel.length === 2)
  check('merge dedupes the shared email', merged.email.length === 1)
  check('merge unions both URLs', merged.url.length === 2)
  check('merge unions both addresses', merged.adr.length === 2)
  check('merge unions both custom fields', merged.custom.length === 2)
  check('merge unions CATEGORIES', getCategories(merged).sort().join('|') === 'Friends|Work')
  check(
    'merge keeps the primary REV and does not add a second',
    merged.unknownLines.filter((line) => getPropertyName(line) === 'REV').length === 1
  )

  for (const field of ['tel', 'email', 'url', 'adr', 'custom']) {
    const sourceKeys = new Set()
    for (const contact of emailGroup.contacts) {
      for (const key of listKeys(contact, field)) sourceKeys.add(key)
    }
    const mergedKeys = new Set(listKeys(merged, field))
    check(`merge keeps every distinct ${field}`, [...sourceKeys].every((key) => mergedKeys.has(key)))
  }

  const noteGroup = groups.find((group) => group.contacts.length === 2 && group.contacts.every((c) => c.fn === 'Note Conflict'))
  const noteFirst = noteGroup.contacts.find((c) => c.note === 'First note')
  const noteSecond = noteGroup.contacts.find((c) => c.note === 'Second note')
  check('default merge keeps the primary note', buildMerge(noteGroup.contacts, noteFirst.id, {}).note === 'First note')
  check(
    'merge honors a chosen note',
    buildMerge(noteGroup.contacts, noteFirst.id, { note: noteSecond.id }).note === 'Second note'
  )
  check(
    'merge can keep both notes joined by a blank line',
    buildMerge(noteGroup.contacts, noteFirst.id, { note: NOTE_KEEP_BOTH }).note === 'First note\n\nSecond note'
  )
  check(
    'merge accepts a Map of choices',
    buildMerge(noteGroup.contacts, noteFirst.id, new Map([['note', noteSecond.id]])).note === 'Second note'
  )

  const uidA = parseVCardFile(vcard('UID A', 'UID:one\nEMAIL:u@example.com\n')).contacts[0]
  const uidB = parseVCardFile(vcard('UID B', 'UID:two\nEMAIL:u@example.com\n')).contacts[0]
  check('DUP-4: conflicting UIDs require an explicit merge choice', buildMerge([uidA, uidB], uidA.id, {}), null)
  const uidMerged = buildMerge([uidA, uidB], uidA.id, { uid: uidB.id })
  check('DUP-4: merge keeps the chosen UID', getUid(uidMerged) === 'two')
  check('merge never adds a second UID line', uidMerged.unknownLines.filter((line) => getPropertyName(line) === 'UID').length === 1)
  check('DUP-4: merge reports the discarded UID', uidMerged.mergeDropped.some(({ field, value }) => field === 'uid' && value === 'one'))

  const noUidPrimary = parseVCardFile(vcard('No UID', 'EMAIL:u@example.com\n')).contacts[0]
  const withUidOther = parseVCardFile(vcard('With UID', 'UID:other-uid\nEMAIL:u@example.com\n')).contacts[0]
  const noUidMerged = buildMerge([noUidPrimary, withUidOther], noUidPrimary.id, {})
  check('a primary without a UID adopts the first other UID', getUid(noUidMerged) === 'other-uid')
  check(
    'adopting another UID still keeps exactly one UID line',
    noUidMerged.unknownLines.filter((line) => getPropertyName(line) === 'UID').length === 1
  )

  const groupedUidPlain = plainContact({
    id: 'grouped-uid-plain',
    fn: 'Grouped UID Merge',
    email: [{ id: 'eg1', type: 'WORK', value: 'grouped-merge@example.com' }],
  })
  const groupedUidOther = plainContact({
    id: 'grouped-uid-other',
    fn: 'Grouped UID Merge',
    email: [{ id: 'eg2', type: 'WORK', value: 'grouped-merge@example.com' }],
    unknownLines: ['item1.UID:grouped-sync-id', 'item1.X-ABLabel:sync'],
  })
  const groupedUidMerged = buildMerge([groupedUidPlain, groupedUidOther], groupedUidPlain.id, {})
  check('a merge adopts a grouped UID when the primary has none', getUid(groupedUidMerged) === 'grouped-sync-id')

  const prodA = plainContact({ id: 'prod-a', fn: 'Prod', unknownLines: ['PRODID:-//A//EN', 'REV:2024-01-01'] })
  const prodB = plainContact({ id: 'prod-b', fn: 'Prod', unknownLines: ['PRODID:-//B//EN', 'REV:2024-02-02'] })
  const prodMerged = buildMerge([prodA, prodB], prodA.id, {})
  check(
    'merge keeps the primary PRODID and REV',
    prodMerged.unknownLines.includes('PRODID:-//A//EN') && prodMerged.unknownLines.includes('REV:2024-01-01')
  )
  check(
    'merge never adds a second PRODID or REV',
    prodMerged.unknownLines.filter((line) => getPropertyName(line) === 'PRODID').length === 1 &&
      prodMerged.unknownLines.filter((line) => getPropertyName(line) === 'REV').length === 1
  )

  check('buildMerge returns null for empty input', buildMerge([], 'missing') === null)
  check('findMergeConflicts returns no conflicts for one contact', findMergeConflicts([emailOne], emailOne.id).length === 0)
}

console.log('\n== duplicates: store updates ==')
{
  await loadFiles([
    new FakeFile(
      'duplicates-store.vcf',
      [vcard('Keep Me', 'EMAIL:keep@example.com\n'), vcard('Remove Me', 'EMAIL:keep@example.com\n'), vcard('Other')].join('')
    ),
  ])
  const file = get(files).find((f) => f.name === 'duplicates-store.vcf')
  const [keep, remove, other] = file.contacts
  const merged = buildMerge([keep, remove], keep.id, {})

  toggleSelect(file.id, remove.id)
  toggleSelect(file.id, other.id)
  let notifications = 0
  const unsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const removed = mergeContacts(file.id, keep.id, merged, [remove.id])
  unsubscribe()

  const after = get(files).find((f) => f.id === file.id)
  check(
    'mergeContacts removes exactly the removed id',
    removed === 1 && after.contacts.length === 2 && !after.contacts.some((c) => c.id === remove.id)
  )
  check('mergeContacts keeps the primary contact', after.contacts.some((c) => c.id === keep.id))
  check('mergeContacts marks the merged contact edited', after.contacts.find((c) => c.id === keep.id).edited === true)
  check('mergeContacts keeps the primary raw snapshot', after.contacts.find((c) => c.id === keep.id).raw === keep.raw)
  check('mergeContacts removes removed ids from the selection', !(get(selection).get(file.id)?.has(remove.id) ?? false))
  check('mergeContacts leaves other selected ids selected', get(selection).get(file.id)?.has(other.id) === true)
  check('mergeContacts performs one files update', notifications === 1)

  check('mergeContacts ignores an unknown file', mergeContacts('missing-file', keep.id, merged, [remove.id]) === 0)
  check('mergeContacts ignores an unknown primary', mergeContacts(file.id, 'missing-contact', merged, []) === 0)

  await loadFiles([new FakeFile('duplicates-delete.vcf', [vcard('Copy Keep'), vcard('Copy Remove')].join(''))])
  const deleteFile = get(files).find((f) => f.name === 'duplicates-delete.vcf')
  const [copyKeep, copyRemove] = deleteFile.contacts
  toggleSelect(deleteFile.id, copyRemove.id)
  notifications = 0
  const unsubscribeDelete = files.subscribe(() => notifications++)
  notifications = 0
  const deleted = removeDuplicateCopies(deleteFile.id, copyKeep.id, [copyRemove.id])
  unsubscribeDelete()

  const deleteAfter = get(files).find((f) => f.id === deleteFile.id)
  check(
    'removeDuplicateCopies removes exactly the requested id',
    deleted === 1 && deleteAfter.contacts.length === 1 && deleteAfter.contacts[0].id === copyKeep.id
  )
  check('removeDuplicateCopies leaves the kept contact unedited', deleteAfter.contacts[0].edited === undefined)
  check('removeDuplicateCopies cleans the selection', !(get(selection).get(deleteFile.id)?.has(copyRemove.id) ?? false))
  check('removeDuplicateCopies performs one files update', notifications === 1)

  const bulkCards = [
    vcard('Bulk A', 'EMAIL:bulk-a@example.com\n'),
    vcard('Bulk A', 'EMAIL:bulk-a@example.com\n'),
    vcard('Bulk B', 'EMAIL:bulk-b@example.com\n'),
    vcard('Bulk B', 'EMAIL:bulk-b@example.com\n'),
  ].join('')
  await loadFiles([new FakeFile('duplicates-bulk.vcf', bulkCards)])
  const bulkFile = get(files).find((f) => f.name === 'duplicates-bulk.vcf')
  const bulkGroups = findDuplicateGroups(bulkFile.contacts)
  const bulkMerges = bulkGroups.map((group) => ({
    primaryId: group.primaryId,
    mergedContact: buildMerge(group.contacts, group.primaryId, {}),
    removedIds: group.contactIds.filter((id) => id !== group.primaryId),
  }))
  notifications = 0
  const unsubscribeBulk = files.subscribe(() => notifications++)
  notifications = 0
  const bulkRemoved = mergeDuplicateGroups(bulkFile.id, bulkMerges)
  unsubscribeBulk()
  const bulkAfter = get(files).find((f) => f.id === bulkFile.id)
  check('bulk merge removes the expected contacts', bulkRemoved === 2 && bulkAfter.contacts.length === 2)
  check('bulk merge performs one files update', notifications === 1)
  check('bulk merge marks both survivors edited', bulkAfter.contacts.every((c) => c.edited === true))
}

console.log('\n== duplicates: bad input and speed ==')
{
  check('findDuplicateGroups handles missing input', findDuplicateGroups().length === 0)
  check('findDuplicateGroups handles empty input', findDuplicateGroups([]).length === 0)
  check('findDuplicateGroups ignores malformed contacts', findDuplicateGroups([null, undefined, {}, { id: 'x' }]).length === 0)
  const duplicateIds = findDuplicateGroups([
    plainContact({ id: 'same', fn: 'Same Id', email: [{ id: 'e', type: 'WORK', value: 'same-id@example.com' }] }),
    plainContact({ id: 'same', fn: 'Same Id', email: [{ id: 'e', type: 'WORK', value: 'same-id@example.com' }] }),
  ])
  check('DUP-8: duplicate contact ids do not build a bogus group', duplicateIds.length === 0)
  check('DUP-8: duplicate contact ids are surfaced', duplicateIds.duplicateIds?.join(','), 'same')
  const validA = plainContact({ id: 'valid-a', fn: 'Same Id', email: [{ value: 'valid@example.com' }] })
  const validB = { ...validA, id: 'valid-b' }
  const ambiguous = findDuplicateGroups([validA, plainContact({ id: validA.id }), validB])
  check('DUP-8: even a blank card can make another card ID ambiguous', ambiguous.duplicateIds.join(','), validA.id)
  check('DUP-8: neither occurrence of an ambiguous ID can be merged', ambiguous.length, 0)
  check(
    'findDuplicateGroups accepts a null options object',
    findDuplicateGroups(
      [plainContact({ id: 'a', fn: 'Same' }), plainContact({ id: 'b', fn: 'Same' })],
      null
    ).length === 0
  )
  check('findMergeConflicts handles empty input', findMergeConflicts([], 'x').length === 0)
  check(
    'getIdenticalMergePlan handles null',
    getIdenticalMergePlan(null).groups.length === 0 && getIdenticalMergePlan(null).removedCount === 0
  )
  check('isIdentical rejects null input', isIdentical(null, null) === false)

  const protoA = plainContact({
    id: 'proto-a',
    fn: '__proto__',
    custom: [{ id: 'x1', key: 'X-__proto__', value: 'one' }],
    unknownLines: ['CATEGORIES:__proto__', 'PRODID:__proto__', 'X-__PROTO__:two'],
  })
  const protoB = plainContact({
    id: 'proto-b',
    fn: '__proto__',
    custom: [{ id: 'x2', key: 'X-__PROTO__', value: 'two' }],
    unknownLines: ['CATEGORIES:__proto__', 'REV:__proto__'],
  })
  const protoGroups = findDuplicateGroups([protoA, protoB], { matchNameOnly: true })
  const protoMerged = buildMerge([protoA, protoB], protoA.id, {})
  check('a __proto__ name does not break duplicate finding', protoGroups.length === 1)
  check(
    'a __proto__ group and property do not pollute Object.prototype',
    Object.prototype.polluted === undefined && Object.getPrototypeOf({}) === Object.prototype
  )
  check('a __proto__ custom field survives the merge', protoMerged.custom.some((item) => item.key.toLowerCase() === 'x-__proto__'))
  check('a __proto__ group survives the merge', getCategories(protoMerged).includes('__proto__'))
  check('a __proto__ property line survives the merge', protoMerged.unknownLines.includes('PRODID:__proto__'))

  const huge = 'A'.repeat(1000000)
  const hugeA = plainContact({ id: 'huge-a', fn: 'Huge', note: huge })
  const hugeB = plainContact({ id: 'huge-b', fn: 'Huge', note: huge })
  const hugeStart = Date.now()
  const hugeIdentical = isIdentical(hugeA, hugeB)
  check('a 1 MB value is handled without throwing', hugeIdentical === true)
  check('a 1 MB value is handled in under 2 seconds', Date.now() - hugeStart < 2000)

  const odd = 'Zoë 😀 \u0000 \u202E "quote" \\ ; ,'
  const oddA = plainContact({ id: 'odd-a', fn: 'Odd', note: odd, custom: [{ id: 'x', key: 'X-ODD', value: odd }] })
  const oddB = plainContact({ id: 'odd-b', fn: 'Odd', note: odd, custom: [{ id: 'x2', key: 'X-ODD', value: odd }] })
  const oddMerged = buildMerge([oddA, oddB], oddA.id, {})
  check('odd characters survive a merge', oddMerged.note === odd && oddMerged.custom[0]?.value === odd)
  check('odd characters survive export and re-parse', parseVCardFile(serializeVCardFile([oddMerged])).contacts[0]?.note === odd)

  const many = []
  for (let i = 0; i < 5000; i++) {
    many.push(
      plainContact({
        id: `speed-${i}`,
        fn: `Speed Person ${i}`,
        n: { family: `Person${i}`, given: 'Speed', additional: '', prefix: '', suffix: '' },
        email: [{ id: `e-${i}`, type: 'WORK', value: `speed${i}@example.com` }],
        tel: [{ id: `t-${i}`, type: 'CELL', value: `+1 555 ${String(1000 + i).padStart(4, '0')}` }],
      })
    )
  }
  for (let i = 0; i < 10; i++) {
    many.push(
      plainContact({
        id: `speed-dup-${i}`,
        fn: `Speed Person ${i}`,
        n: { family: `Person${i}`, given: 'Speed', additional: '', prefix: '', suffix: '' },
        email: [{ id: `ed-${i}`, type: 'WORK', value: `speed${i}@example.com` }],
        tel: [{ id: `td-${i}`, type: 'CELL', value: `+1 555 ${String(1000 + i).padStart(4, '0')}` }],
      })
    )
  }
  const speedStart = Date.now()
  const speedGroups = findDuplicateGroups(many)
  const speedMs = Date.now() - speedStart
  check('5000 contacts are checked in under 2 seconds', speedMs < 2000)
  check('the 5000-contact run finds the ten duplicate pairs', speedGroups.length === 10)
}

console.log('\n== duplicates: property checks (random contacts, shuffled order) ==')
{
  // Deterministic PRNG (mulberry32): a failure is reproducible from its seed.
  const makeRandom = (seed) => {
    let state = seed >>> 0
    return () => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const pick = (rand, values) => values[Math.floor(rand() * values.length)]
  const shuffled = (rand, values) => {
    const out = [...values]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }

  const FIRST = ['Ann', 'Bob', 'Cara', 'Dan', 'Eve', 'Finn']
  const LAST = ['Lee', 'Park', 'Stone', 'Wong']
  const randomContact = (rand, id) => {
    const first = pick(rand, FIRST)
    const last = pick(rand, LAST)
    const hasEmail = rand() < 0.7
    return plainContact({
      id,
      fn: `${first} ${last}`,
      n: { family: last, given: first, additional: '', prefix: '', suffix: '' },
      org: pick(rand, ['', 'Acme', 'Beta Ltd']),
      note: pick(rand, ['', 'met at work']),
      email: hasEmail
        ? [{ id: `e-${id}`, type: pick(rand, ['HOME', 'WORK']), value: `person${Math.floor(rand() * 12)}@example.com` }]
        : [],
      tel:
        !hasEmail || rand() < 0.4
          ? [{ id: `t-${id}`, type: 'CELL', value: `+1 555 ${String(100 + Math.floor(rand() * 20)).padStart(4, '0')}` }]
          : [],
      adr:
        rand() < 0.3
          ? [
              {
                id: `a-${id}`,
                type: pick(rand, ['HOME', 'WORK']),
                poBox: '',
                ext: '',
                street: `${Math.floor(rand() * 9) + 1} Main St`,
                city: 'Town',
                region: 'ST',
                postalCode: '12345',
                country: 'USA',
                display: '',
              },
            ]
          : [],
      custom: rand() < 0.4 ? [{ id: `c-${id}`, key: 'X-CODE', value: String(Math.floor(rand() * 4)) }] : [],
      unknownLines: [
        ...(rand() < 0.3 ? ['BDAY:1990-01-01'] : []),
        ...(rand() < 0.3 ? [`CATEGORIES:Group${Math.floor(rand() * 3)}`] : []),
        ...(rand() < 0.3 ? [`X-RANDOM:${Math.floor(rand() * 5)}`] : []),
      ],
    })
  }

  // --- property 1: the duplicate partition and its flags ignore input order ---
  let partitionFailures = []
  let pairChecks = 0
  for (let seed = 1; seed <= 4; seed++) {
    const rand = makeRandom(seed)
    const contacts = []
    for (let i = 0; i < 40; i++) contacts.push(randomContact(rand, `r-${seed}-${i}`))
    // Copies share every identifier but differ in the fields a merge has to choose between.
    for (let i = 0; i < 12; i++) {
      const base = contacts[i * 2]
      contacts.push({
        ...base,
        id: `copy-${seed}-${i}`,
        note: `copy ${i}`,
        org: '',
        unknownLines: [...base.unknownLines, `PHOTO;ENCODING=b;TYPE=JPEG:AAAA${i}`],
      })
    }
    const partitionOf = (list) =>
      findDuplicateGroups(list)
        .map((group) => group.contactIds.slice().sort().join(','))
        .sort()
        .join('|')
    const referenceGroups = findDuplicateGroups(contacts)
    const referencePartition = partitionOf(contacts)
    for (let run = 0; run < 4; run++) {
      const order = shuffled(rand, contacts)
      const groups = findDuplicateGroups(order)
      if (partitionOf(order) !== referencePartition) partitionFailures.push(`seed ${seed} run ${run}: partition`)
      const byKey = new Map(groups.map((group) => [group.contactIds.slice().sort().join(','), group]))
      for (const group of referenceGroups) {
        const key = group.contactIds.slice().sort().join(',')
        if (byKey.get(key)?.chained !== group.chained) partitionFailures.push(`seed ${seed} run ${run}: chained`)
      }
    }

    const seenIds = new Set()
    for (const group of referenceGroups) {
      for (const id of group.contactIds) {
        if (seenIds.has(id)) partitionFailures.push(`seed ${seed}: ${id} in two groups`)
        seenIds.add(id)
      }
      const byId = new Map(group.contacts.map((contact) => [contact.id, contact]))
      for (const pair of group.pairs) {
        const match = matchContacts(byId.get(pair.aId), byId.get(pair.bId))
        pairChecks++
        if (!match || match.reason !== pair.reason || match.strength !== pair.strength) {
          partitionFailures.push(`seed ${seed}: bad pair ${pair.aId}/${pair.bId}`)
        }
      }
      const completePairs = (group.contacts.length * (group.contacts.length - 1)) / 2
      if (group.chained !== (group.pairs.length < completePairs)) {
        partitionFailures.push(`seed ${seed}: chained flag does not match the pair count`)
      }
    }
  }
  check(
    'random duplicate partitions and flags are stable under shuffling',
    partitionFailures.slice(0, 3).join(' ; ') || 'none',
    'none'
  )
  check('the random runs reported real, matching pairs', pairChecks > 0, true)

  // --- property 2: a merge keeps every list value, X- field, group and media ---
  const typeKey = (item) => normalizeText(item?.type).toLowerCase()
  const unionKeys = (contact, field) => {
    const items = Array.isArray(contact?.[field]) ? contact[field] : []
    if (field === 'tel') return items.map((item) => `${typeKey(item)}|${normalizePhone(item?.value)}`).filter(Boolean)
    if (field === 'email') return items.map((item) => `${typeKey(item)}|${normalizeEmail(item?.value)}`).filter(Boolean)
    if (field === 'url') return items.map((item) => `${typeKey(item)}|${normalizeText(item?.value)}`).filter(Boolean)
    if (field === 'adr') {
      return items
        .map(
          (adr) =>
            `${typeKey(adr)}|${[adr?.poBox, adr?.ext, adr?.street, adr?.city, adr?.region, adr?.postalCode, adr?.country]
              .map((value) => normalizeText(value))
              .join('|')}`
        )
        .filter((key) => key.replace(/\|/g, ''))
    }
    return items
      .map((item) => {
        const key = normalizeText(item?.key).toUpperCase()
        return key ? `${normalizeText(item?.group).toLowerCase()}|${key}|${normalizeText(item?.value)}` : ''
      })
      .filter(Boolean)
  }
  const keptUnknownProperty = (line) =>
    !['UID', 'PRODID', 'REV', 'CATEGORIES', 'BDAY', 'PHOTO', 'VERSION', 'BEGIN', 'END'].includes(
      getPropertyName(line)
    )
  const mergeFailures = []
  let mergeGroupsChecked = 0
  for (let seed = 11; seed <= 14; seed++) {
    const rand = makeRandom(seed)
    const contacts = []
    for (let i = 0; i < 30; i++) contacts.push(randomContact(rand, `m-${seed}-${i}`))
    for (let i = 0; i < 10; i++) {
      const base = contacts[i]
      contacts.push({
        ...base,
        id: `mc-${seed}-${i}`,
        fn: i % 2 ? base.fn : `${base.fn} Jr`,
        org: `Org ${i}`,
        note: `note ${i}`,
        tel: [...base.tel, { id: `mt-${seed}-${i}`, type: 'WORK', value: `+1 555 9${String(i).padStart(3, '0')}` }],
        unknownLines: [
          ...base.unknownLines,
          `PHOTO;ENCODING=b;TYPE=JPEG:AAAA${i}`,
          `BDAY:199${i % 10}-0${(i % 9) + 1}-01`,
        ],
        custom: [...base.custom, { id: `mx-${seed}-${i}`, key: 'X-EXTRA', value: `v${i}` }],
      })
    }

    for (const group of findDuplicateGroups(contacts)) {
      mergeGroupsChecked++
      const label = `${seed}/${group.contactIds.join('+')}`
      const before = JSON.stringify(group.contacts)
      const primary = group.contacts.find((contact) => contact.id === group.primaryId)
      const choices = {}
      for (const conflict of findMergeConflicts(group.contacts, group.primaryId)) {
        choices[conflict.field] = conflict.options[0].contactId
      }
      const merged = buildMerge(group.contacts, group.primaryId, choices)
      if (JSON.stringify(group.contacts) !== before) mergeFailures.push(`${label}: merge mutated its input`)
      if (merged.id !== primary.id) mergeFailures.push(`${label}: id`)
      if (merged.edited !== true) mergeFailures.push(`${label}: edited`)
      if (merged.raw !== primary.raw) mergeFailures.push(`${label}: raw`)

      for (const field of ['tel', 'email', 'url', 'adr', 'custom']) {
        const sourceKeys = new Set(group.contacts.flatMap((contact) => unionKeys(contact, field)))
        const mergedKeys = unionKeys(merged, field)
        for (const key of sourceKeys) {
          if (!mergedKeys.includes(key)) mergeFailures.push(`${label}: lost ${field} ${key}`)
        }
        if (new Set(mergedKeys).size !== mergedKeys.length) mergeFailures.push(`${label}: duplicate ${field}`)
      }

      for (const contact of group.contacts) {
        for (const line of contact.unknownLines ?? []) {
          if (keptUnknownProperty(line) && !merged.unknownLines.includes(line)) {
            mergeFailures.push(`${label}: lost line ${line}`)
          }
        }
      }

      const sourceCategories = new Set(
        group.contacts.flatMap((contact) => getCategories(contact)).map((name) => name.toLowerCase())
      )
      const mergedCategories = new Set(getCategories(merged).map((name) => name.toLowerCase()))
      for (const name of sourceCategories) {
        if (!mergedCategories.has(name)) mergeFailures.push(`${label}: lost group ${name}`)
      }

      const photos = group.contacts.flatMap((contact) =>
        (contact.unknownLines ?? []).filter((line) => getPropertyName(line) === 'PHOTO')
      )
      if (photos.length > 0) {
        const mergedPhotos = merged.unknownLines.filter((line) => getPropertyName(line) === 'PHOTO')
        if (mergedPhotos.length === 0) mergeFailures.push(`${label}: lost every photo`)
        if (mergedPhotos.some((line) => !photos.includes(line))) mergeFailures.push(`${label}: invented a photo`)
      }
      const birthdays = group.contacts.flatMap((contact) =>
        (contact.unknownLines ?? []).filter((line) => getPropertyName(line) === 'BDAY')
      )
      if (birthdays.length > 0) {
        const mergedBirthdays = merged.unknownLines.filter((line) => getPropertyName(line) === 'BDAY')
        if (mergedBirthdays.length === 0) mergeFailures.push(`${label}: lost every birthday`)
        if (mergedBirthdays.some((line) => !birthdays.includes(line))) mergeFailures.push(`${label}: invented a birthday`)
      }
    }
  }
  check('the random runs produced mergeable groups', mergeGroupsChecked > 0, true)
  check(
    'random merges keep every list value, X- field, group, photo and birthday source',
    mergeFailures.slice(0, 3).join(' ; ') || 'none',
    'none'
  )

  // --- duplicate and merge audit regressions ---
  const sharedEmailA = plainContact({
    id: 'fam-a',
    fn: 'Mom Smith',
    email: [{ id: 'e1', type: 'HOME', value: 'family@example.com' }],
  })
  const sharedEmailB = plainContact({
    id: 'fam-b',
    fn: 'Dad Smith',
    email: [{ id: 'e2', type: 'HOME', value: 'family@example.com' }],
  })
  check(
    'DUP-1: a shared family email with different names is only a weak match',
    matchContacts(sharedEmailA, sharedEmailB)?.strength,
    'weak'
  )
  const familyTarget = { id: 'family-target', contacts: [sharedEmailA, sharedEmailB] }
  const familyReference = { id: 'family-ref', contacts: [sharedEmailA] }
  check('DUP-1: cleanup keeps the other person by default', compareForCleanup(familyTarget, [familyReference]).keep[0]?.id, sharedEmailB.id)
  const bothInReference = { id: 'family-both', contacts: [sharedEmailB, sharedEmailA] }
  check('DUP-1: a weaker email match cannot hide an exact match', compareForCleanup({ ...familyTarget, contacts: [sharedEmailA] }, [bothInReference]).remove.length, 1)

  const uidPlain = plainContact({ id: 'uid-plain', fn: 'Uid Person', email: [{ id: 'e3', type: 'WORK', value: 'uid@example.com' }] })
  const uidTagged = plainContact({
    id: 'uid-tagged',
    fn: 'Uid Person',
    email: [{ id: 'e4', type: 'WORK', value: 'uid@example.com' }],
    unknownLines: ['UID:sync-123'],
  })
  check(
    'DUP-4: a merge keeps the only UID when the primary has none',
    getUid(buildMerge([uidPlain, uidTagged], uidPlain.id, {})),
    'sync-123'
  )

  const typeA = plainContact({
    id: 'type-a',
    fn: 'Type Person',
    tel: [{ id: 'ta', type: 'HOME', value: '555-1111' }],
    adr: [{ id: 'aa', type: 'HOME', poBox: '', ext: '', street: '1 Main St', city: 'Town', region: 'ST', postalCode: '12345', country: 'USA', display: '' }],
    custom: [{ id: 'xa', key: 'X-ABDATE', group: 'item1', value: '2024-01-02' }],
  })
  const typeB = plainContact({
    id: 'type-b',
    fn: 'Type Person',
    tel: [{ id: 'tb', type: 'WORK', value: '5551111' }],
    adr: [{ id: 'ab', type: 'WORK', poBox: '', ext: '', street: '1 Main St', city: 'Town', region: 'ST', postalCode: '12345', country: 'USA', display: '' }],
    custom: [{ id: 'xb', key: 'X-ABDATE', group: 'item2', value: '2024-01-02' }],
  })
  const typeMerged = buildMerge([typeA, typeB], typeA.id, {})
  check('DUP-5/COR-4: the same phone with two types keeps both entries', typeMerged.tel.length, 2)
  check('DUP-5/COR-4: the same address with two types keeps both entries', typeMerged.adr.length, 2)
  check(
    'DUP-5: the same X- value in two groups keeps both entries',
    typeMerged.custom.filter((item) => item.key === 'X-ABDATE').length,
    2
  )
  const labeledCard = (side) => {
    const lines = [
      'item1.TEL;TYPE=WORK:5550101234',
      'item2.EMAIL;TYPE=WORK:labels@example.com',
      'item3.URL;TYPE=WORK:https://example.com',
      'item4.ADR;TYPE=WORK:;;1 Main St;Town;;;',
    ].map((line, index) => `${line}\nitem${index + 1}.X-ABLabel:${side} ${index + 1}\n`).join('')
    return vcard('Label Person', lines)
  }
  const labeledContacts = parseVCardFile(labeledCard('Reception') + labeledCard('Switchboard')).contacts
  const labeledGroup = findDuplicateGroups(labeledContacts)[0]
  check('DUP-5: different labels prevent an identical bulk merge', labeledGroup.identical, false)
  const labelMerge = buildMerge(labeledContacts, labeledGroup.primaryId)
  const mergedLabelExport = serializeVCardFile([labelMerge])
  const [labelsAfterExport] = parseVCardFile(mergedLabelExport).contacts
  for (const [index, field] of ['tel', 'email', 'url', 'adr'].entries()) {
    check(
      `DUP-5: both ${field} labels survive merge and export`,
      labelsAfterExport[field].map((item) => item.label).sort().join('|'),
      `Reception ${index + 1}|Switchboard ${index + 1}`
    )
  }
  check('DUP-5: preserving both labels passes the export check', checkExportedContacts([labelMerge], mergedLabelExport).ok, true)

  const photoA = plainContact({
    id: 'photo-a',
    fn: 'Media Person',
    email: [{ id: 'e5', type: 'WORK', value: 'media@example.com' }],
    unknownLines: ['PHOTO;ENCODING=b;TYPE=JPEG:AAAA', 'BDAY:1990-01-01'],
  })
  const photoB = plainContact({
    id: 'photo-b',
    fn: 'Media Person',
    email: [{ id: 'e6', type: 'WORK', value: 'media@example.com' }],
    unknownLines: ['PHOTO;ENCODING=b;TYPE=JPEG:BBBB', 'BDAY:1991-02-02'],
  })
  check(
    'DUP-6: a photo conflict without an explicit choice refuses the merge',
    buildMerge([photoA, photoB], photoA.id, {}),
    null
  )
  const photoMerged = buildMerge([photoA, photoB], photoA.id, { photo: photoB.id, bday: photoB.id })
  check(
    'DUP-6: an explicit photo choice keeps exactly one chosen photo',
    photoMerged.unknownLines.filter((line) => getPropertyName(line) === 'PHOTO').length === 1 &&
      photoMerged.unknownLines.includes('PHOTO;ENCODING=b;TYPE=JPEG:BBBB'),
    true
  )
  check(
    'DUP-6: an explicit birthday choice keeps exactly one chosen birthday',
    photoMerged.unknownLines.filter((line) => getPropertyName(line) === 'BDAY').length === 1 &&
      photoMerged.unknownLines.includes('BDAY:1991-02-02'),
    true
  )
  check('DUP-6: conflicting media values are reported as dropped', photoMerged.mergeDropped.map(({ field }) => field).sort().join(','), 'bday,photo')
  await loadFiles([new FakeFile('duplicates-bulk-conflict.vcf', labeledCard('Reception') + labeledCard('Switchboard'))])
  const labeledFile = get(files).find((file) => file.name === 'duplicates-bulk-conflict.vcf')
  const [firstLabeled, secondLabeled] = labeledFile.contacts
  check(
    'DUP-6: the store rejects bulk removal of a contact with a different label',
    mergeDuplicateGroups(labeledFile.id, [{ primaryId: firstLabeled.id, mergedContact: firstLabeled, removedIds: [secondLabeled.id] }]),
    0
  )
  check('DUP-6: a rejected bulk merge leaves the file intact', get(files).find(({ id }) => id === labeledFile.id) === labeledFile)

  const tieCard = (org, id) =>
    plainContact({
      id,
      fn: 'Tie Person',
      n: { family: 'Person', given: 'Tie', additional: '', prefix: '', suffix: '' },
      org,
      email: [{ id: `e-${id}`, type: 'WORK', value: 'tie@example.com' }],
    })
  const tieCards = [tieCard('Org A', 'tie-a'), tieCard('Org B', 'tie-b'), tieCard('Org C', 'tie-c')]
  const forward = findDuplicateGroups(tieCards)[0]
  const backward = findDuplicateGroups([...tieCards].reverse())[0]
  check(
    'DUP-7: a tied primary is deterministic, so the merge is order-independent',
    `${buildMerge(forward.contacts, forward.primaryId, {}).org}|${buildMerge(backward.contacts, backward.primaryId, {}).org}`,
    'Org A|Org A'
  )
  check('DUP-7: the group id is deterministic', forward.id === backward.id, true)
  const fallbackCards = [
    { ...tieCards[0], org: '', title: 'Lead', note: 'Main card' },
    tieCards[1],
    tieCards[2],
  ]
  check('DUP-7: a missing primary value uses a stable fallback', buildMerge(fallbackCards.toReversed(), 'tie-a').org, 'Org B')

  // --- categories: escaped separators, case folding and empty names ---
  const categoryNames = ['Family, Friends', 'A\\B', 'Semi;colon', 'Case', 'case', '', '  ', ',', ' lead']
  const categoryContact = setCategories(plainContact({ id: 'cat-roundtrip' }), categoryNames)
  const categoryRoundTrip = parseVCardFile(serializeVCardFile([categoryContact])).contacts[0]
  check(
    'group names with commas, backslashes and semicolons round-trip',
    getCategories(categoryRoundTrip).join('|'),
    'Family, Friends|A\\B|Semi;colon|Case|,|lead'
  )
  const categoryLines = categoryContact.unknownLines.filter((line) => /^CATEGORIES:/i.test(line))
  check(
    'empty and whitespace-only group names are dropped, not written as blanks',
    categoryLines.length === 1 && !/:$/.test(categoryLines[0]),
    true
  )
  const caseMerged = buildMerge(
    [
      plainContact({ id: 'case-a', fn: 'Case', email: [{ id: 'e7', type: 'WORK', value: 'case@example.com' }], unknownLines: ['CATEGORIES:Work'] }),
      plainContact({ id: 'case-b', fn: 'Case', email: [{ id: 'e8', type: 'WORK', value: 'case@example.com' }], unknownLines: ['CATEGORIES:WORK'] }),
    ],
    'case-a',
    {}
  )
  check('a merge folds group names that differ only by case', getCategories(caseMerged).length, 1)
}

console.log('\n== build hardening: CSP and security headers ==')
{
  const { build, resolveConfig } = await import('vite')
  const { output } = await build({ logLevel: 'silent', build: { write: false } })
  const builtIndex = output.find((item) => item.fileName === 'index.html').source
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(builtIndex)
  const policy = meta?.[1]
  const { server, preview } = await resolveConfig({}, 'serve')
  check('the built index.html carries the fallback CSP meta tag', Boolean(meta))
  check(
    'the fallback CSP blocks connections and inline stylesheets but allows local workers and photo previews',
    policy?.split('; ').sort().join('; '),
    "base-uri 'none'; connect-src 'none'; default-src 'none'; form-action 'none'; img-src 'self' blob:; object-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; worker-src 'self'"
  )
  check(
    'the CSP meta tag precedes the built scripts and stylesheets',
    Boolean(meta && meta.index < builtIndex.indexOf('<script') && meta.index < builtIndex.indexOf('rel="stylesheet"'))
  )
  check(
    'the preview CSP matches the fallback and adds frame-ancestors',
    preview.headers['Content-Security-Policy'],
    `${policy}; frame-ancestors 'none'`
  )
  check(
    'the preview server sends nosniff and no-referrer',
    preview.headers['X-Content-Type-Options'] === 'nosniff' &&
      preview.headers['Referrer-Policy'] === 'no-referrer'
  )
  check(
    'the dev server is loopback-only on port 5173 with a strict port',
    server.host === '127.0.0.1' && server.port === 5173 && server.strictPort
  )
  const devPolicy = server.headers['Content-Security-Policy'].split('; ')
  check(
    'the dev CSP allows injected styles and the local hot-update connection',
    devPolicy.includes("style-src 'self' 'unsafe-inline'") &&
      devPolicy.includes("connect-src 'self' ws://127.0.0.1:5173")
  )
}

console.log('\n== settings persistence ==')
{
  check('default dragAction is copy', get(settings).dragAction === 'copy')
  updateSetting('dragAction', 'move')
  check('updateSetting updates the store', get(settings).dragAction === 'move')
  check('updateSetting persists to localStorage', JSON.parse(storageBacking['vcard-manager:settings']).dragAction === 'move')
}

console.log('\n== settings validation (SEC-2) ==')
{
  const saved = storageBacking['vcard-manager:settings']

  storageBacking['vcard-manager:settings'] =
    '{"dragAction":"delete-everything","extra":"ignored","__proto__":{"polluted":1}}'
  const { settings: tampered } = await import(`../src/lib/settings.js?sec2=${Date.now()}`)
  check('SEC-2: an unknown dragAction falls back to copy', get(tampered).dragAction, 'copy')
  check('SEC-2: unknown persisted keys are dropped', 'extra' in get(tampered), false)
  check('SEC-2: persisted objects cannot pollute Object.prototype', ({}).polluted === undefined)

  storageBacking['vcard-manager:settings'] = '{"dragAction":"ask"}'
  const { settings: valid } = await import(`../src/lib/settings.js?sec2b=${Date.now()}`)
  check('SEC-2: a valid dragAction is kept', get(valid).dragAction, 'ask')

  storageBacking['vcard-manager:settings'] = 'null'
  const { settings: nonObject } = await import(`../src/lib/settings.js?sec2c=${Date.now()}`)
  check('SEC-2: non-object settings fall back to defaults', get(nonObject).dragAction, 'copy')

  storageBacking['vcard-manager:settings'] = saved
}

console.log('\n== unsaved changes: revision tokens and the close dialog ==')
{
  // Last section, so resetting the store cannot affect any earlier check.
  files.set([])

  const find = (fileId) => get(files).find((f) => f.id === fileId)
  const openClean = async (name, text) => {
    await loadFiles([new FakeFile(name, text)])
    return get(files).find((f) => f.name === name)
  }

  // ---- opened, new and built-from-contacts files ----
  const opened = await openClean('unsaved.vcf', vcard('Una') + vcard('Vic'))
  check('an opened file is clean', isDirty(opened), false)
  check('an opened file has an integer revision token', Number.isInteger(opened.revision), true)
  check('an opened file starts with savedRevision === revision', opened.savedRevision, opened.revision)

  const emptyId = createNewFile()
  check('a new empty file is clean', isDirty(find(emptyId)), false)

  const cleaned = createFileFromContacts('unsaved (cleaned).vcf', opened.contacts)
  check('a file built from contacts is dirty', isDirty(cleaned), true)
  check('dirtyFiles lists exactly the dirty file ids', [...get(dirtyFiles)].join(','), cleaned.id)

  // ---- one edit ----
  const first = opened.contacts[0]
  updateContact(opened.id, first.id, { ...first, fn: 'Una Edited', edited: true })
  const edited = find(opened.id)
  check('updateContact makes the file dirty', isDirty(edited), true)
  check('updateContact sets a new revision token', edited.revision !== opened.revision, true)
  check('updateContact leaves savedRevision alone', edited.savedRevision, opened.savedRevision)

  // ---- export ----
  let download = null
  global.URL = {
    createObjectURL: (blob) => {
      download = { text: blob.text }
      return 'blob:test'
    },
    revokeObjectURL: () => {},
  }
  global.Blob = class {
    constructor(parts) {
      this.text = String(parts[0])
    }
  }
  global.document = {
    createElement: () => ({
      set download(value) {
        download.name = value
      },
      click() {},
    }),
    body: { appendChild() {}, removeChild() {} },
  }

  check('exportOpenFile reports that it started a download', exportOpenFile(edited), true)
  const exported = find(opened.id)
  check('export makes the file clean', isDirty(exported), false)
  check('export sets savedRevision to the current revision', exported.savedRevision, exported.revision)
  check('export downloads under the file name', download.name, 'unsaved.vcf')
  check('export downloads the serialized vCard text', download.text.includes('FN:Una Edited'), true)

  // ---- selection and layout are not edits ----
  toggleSelect(opened.id, first.id)
  check('selecting contacts does not make a file dirty', isDirty(find(opened.id)), false)
  layoutMode.set('sideBySide')
  check('changing the layout does not make a file dirty', isDirty(find(opened.id)), false)
  layoutMode.set('tabs')
  clearSelection(opened.id)

  // ---- a change after export ----
  batchSetField(opened.id, [first.id], 'org', 'Acme')
  const reEdited = find(opened.id)
  check('a change after export makes the file dirty again', isDirty(reEdited), true)
  check('the post-export token differs from the saved token', reEdited.revision !== reEdited.savedRevision, true)

  exportOpenFile(reEdited)
  check('exporting one file leaves another dirty file alone', get(dirtyFiles).has(cleaned.id), true)
  check('ST-1: an exported but unverified file still warns on unload', get(dirtyFiles).has(opened.id), true)
  confirmExported(opened.id)
  check('ST-1: confirming the export clears the unload warning', get(dirtyFiles).has(opened.id), false)

  // ---- every mutating operation dirties its file ----
  const copySource = await openClean('copy-source.vcf', vcard('Copy Source'))
  const copyTargetId = createNewFile()
  batchCopyToFile(copySource.id, [copySource.contacts[0].id], copyTargetId)
  check('batchCopyToFile makes a new empty target dirty', isDirty(find(copyTargetId)), true)
  check('batchCopyToFile leaves the source clean', isDirty(find(copySource.id)), false)

  const moveSource = await openClean('move-source.vcf', vcard('Move Source'))
  const moveTarget = await openClean('move-target.vcf', vcard('Move Target'))
  batchMoveToFile(moveSource.id, [moveSource.contacts[0].id], moveTarget.id)
  check('batchMoveToFile makes the source dirty', isDirty(find(moveSource.id)), true)
  check('batchMoveToFile makes the target dirty', isDirty(find(moveTarget.id)), true)

  const removeFile = await openClean('remove.vcf', vcard('Removed One') + vcard('Removed Two'))
  batchRemove(removeFile.id, [removeFile.contacts[0].id])
  check('batchRemove makes the file dirty', isDirty(find(removeFile.id)), true)

  const fieldFile = await openClean('field.vcf', vcard('Field Person'))
  batchSetField(fieldFile.id, [fieldFile.contacts[0].id], 'title', 'Boss')
  check('batchSetField makes the file dirty', isDirty(find(fieldFile.id)), true)

  const uidFile = await openClean('uid.vcf', vcard('No Uid'))
  addMissingUids(uidFile.id)
  check('addMissingUids makes the file dirty', isDirty(find(uidFile.id)), true)

  const uidDone = await openClean('uid-done.vcf', 'BEGIN:VCARD\nVERSION:3.0\nFN:Has Uid\nUID:abc\nEND:VCARD\n')
  addMissingUids(uidDone.id)
  check('addMissingUids on a file that needs none keeps it clean', isDirty(find(uidDone.id)), false)

  const groupFile = await openClean('group-edit.vcf', vcard('Group Person'))
  setGroupsForSelected(groupFile.id, [groupFile.contacts[0].id], 'add', ['Team'])
  check('setGroupsForSelected makes the file dirty when it changes something', isDirty(find(groupFile.id)), true)

  const groupNoop = await openClean('group-noop.vcf', vcard('Group Noop', 'CATEGORIES:Team\n'))
  check(
    'setGroupsForSelected reports no change for an unchanged group set',
    setGroupsForSelected(groupNoop.id, [groupNoop.contacts[0].id], 'add', ['Team']),
    0
  )
  check('a no-op group operation keeps the file clean', isDirty(find(groupNoop.id)), false)

  const mergeFile = await openClean('merge.vcf', vcard('Merge One') + vcard('Merge Two'))
  const [mergeOne, mergeTwo] = mergeFile.contacts
  mergeContacts(mergeFile.id, mergeOne.id, { ...mergeOne, fn: 'Merged' }, [mergeTwo.id])
  check('mergeContacts makes the file dirty', isDirty(find(mergeFile.id)), true)

  const dupFile = await openClean('dup.vcf', vcard('Dup One') + vcard('Dup Two'))
  const [dupOne, dupTwo] = dupFile.contacts
  removeDuplicateCopies(dupFile.id, dupOne.id, [dupTwo.id])
  check('removeDuplicateCopies makes the file dirty', isDirty(find(dupFile.id)), true)

  const bulkFile = await openClean('bulk.vcf', vcard('Bulk One') + vcard('Bulk One'))
  const [bulkOne, bulkTwo] = bulkFile.contacts
  mergeDuplicateGroups(bulkFile.id, [
    { primaryId: bulkOne.id, mergedContact: { ...bulkOne, fn: 'Bulk Merged' }, removedIds: [bulkTwo.id] },
  ])
  check('mergeDuplicateGroups makes the file dirty', isDirty(find(bulkFile.id)), true)

  // ---- tokens ----
  const tokens = get(files).map((f) => f.revision)
  check('revision tokens are unique across files', new Set(tokens).size, tokens.length)
  check('every open file has a revision token', tokens.every((t) => Number.isInteger(t)), true)

  // ---- close dialog ----
  const cleanClose = await openClean('close-clean.vcf', vcard('Clean Close'))
  pendingClose.set(null)
  requestCloseFile(cleanClose.id)
  check('a clean file closes without a dialog', get(files).some((f) => f.id === cleanClose.id), false)
  check('no close dialog is pending for a clean file', get(pendingClose), null)

  const dirtyClose = await openClean('close-dirty.vcf', vcard('Dirty Close'))
  batchSetField(dirtyClose.id, [dirtyClose.contacts[0].id], 'org', 'X')
  requestCloseFile(dirtyClose.id)
  check('closing a dirty file asks first', get(pendingClose)?.fileId, dirtyClose.id)
  check('the dirty file stays open while the dialog is up', get(files).some((f) => f.id === dirtyClose.id), true)
  cancelClose()
  check('cancelClose dismisses the dialog', get(pendingClose), null)
  check('cancelClose keeps the file open', get(files).some((f) => f.id === dirtyClose.id), true)

  requestCloseFile(dirtyClose.id)
  confirmClose()
  check('confirmClose closes the file', get(files).some((f) => f.id === dirtyClose.id), false)
  check('confirmClose clears the pending dialog', get(pendingClose), null)

  const exportClose = await openClean('close-export.vcf', vcard('Export Close'))
  batchSetField(exportClose.id, [exportClose.contacts[0].id], 'org', 'Y')
  requestCloseFile(exportClose.id)
  exportOpenFile(find(exportClose.id))
  confirmClose()
  check('exporting from the dialog then closing removes the file', get(files).some((f) => f.id === exportClose.id), false)

  // ---- state integrity: undo restore, selections and pending dialogs ----
  const st2File = await openClean('st2-close-undo.vcf', vcard('St Two'))
  closeFile(st2File.id)
  undo()
  const st2Restored = find(st2File.id)
  check('ST-2/QUAL-3: undo of a clean close restores it clean', st2Restored && isDirty(st2Restored), false)
  check('ST-2: the restored snapshot keeps its saved revision', st2Restored?.savedRevision, st2Restored?.revision)

  const st4File = await openClean('st4-clone.vcf', vcard('St Four', 'TEL:5550100\n'))
  const st4Contact = st4File.contacts[0]
  const st4Updated = { ...st4Contact, tel: [{ ...st4Contact.tel[0] }], org: 'changed' }
  updateContact(st4File.id, st4Contact.id, st4Updated)
  st4Updated.tel[0].value = 'MUTATED'
  check(
    'ST-4: the stored contact is cloned, so later caller mutations do not leak in',
    find(st4File.id).contacts[0].tel[0].value,
    st4Contact.tel[0].value
  )

  const st7File = await openClean('st7-same.vcf', vcard('St Seven'))
  check('ST-7: same-file copy is distinguishable', batchCopyToFile(st7File.id, [st7File.contacts[0].id], st7File.id).sameFile, true)
  check('ST-7: same-file move is distinguishable', batchMoveToFile(st7File.id, [st7File.contacts[0].id], st7File.id).sameFile, true)

  const cor5Source = await openClean('cor5-source.vcf', vcard('Cor Five'))
  const cor5Target = await openClean('cor5-target.vcf', vcard('Cor Five Target'))
  toggleSelect(cor5Source.id, cor5Source.contacts[0].id)
  batchMoveToFile(cor5Source.id, [cor5Source.contacts[0].id], cor5Target.id)
  check('COR-5: a single moved contact is removed from the source selection', get(selection).get(cor5Source.id)?.has(cor5Source.contacts[0].id), false)

  const cor9Source = await openClean('cor9-source.vcf', vcard('Cor Nine'))
  const cor9Target = await openClean('cor9-target.vcf', vcard('Cor Nine Target'))
  toggleSelect(cor9Source.id, cor9Source.contacts[0].id)
  requestDrop(cor9Source.id, [cor9Source.contacts[0].id], cor9Target.id)
  resolveDrop(null)
  check('COR-9: cancelling a drop keeps the source selection', get(selection).get(cor9Source.id)?.has(cor9Source.contacts[0].id), true)

  const st6File = await openClean('st6-pending.vcf', vcard('St Six'))
  batchSetField(st6File.id, [st6File.contacts[0].id], 'org', 'pending')
  requestCloseFile(st6File.id)
  pendingDrop.set({ sourceFileId: 'x', contactIds: [], targetFileId: 'y' })
  undo()
  check('ST-6: undo clears a stale pending close dialog', get(pendingClose), null)
  check('ST-6: undo clears a stale pending drop dialog', get(pendingDrop), null)

  // ---- beforeunload decision ----
  check('beforeunload stays quiet when nothing is dirty', shouldWarnBeforeUnload(new Set()), false)
  check('beforeunload warns when a file is dirty', shouldWarnBeforeUnload(new Set(['f-1'])), true)
  check('beforeunload tolerates a missing set', shouldWarnBeforeUnload(null), false)
  check(
    'dirtyFiles drives the beforeunload decision',
    shouldWarnBeforeUnload(get(dirtyFiles)),
    get(dirtyFiles).size > 0
  )

  // ---- bad input ----
  const empty = await openClean('empty.vcf', '')
  check('an empty file loads clean', isDirty(empty), false)
  check('an empty file has no contacts', empty.contacts.length, 0)

  const hugeText = Array.from({ length: 5000 }, (_, i) => vcard(`Huge ${i}`)).join('')
  const hugeStart = Date.now()
  const huge = await openClean('huge.vcf', hugeText)
  check('a 5000-contact file loads clean', isDirty(huge), false)
  check('a 5000-contact file keeps all 5000 contacts', huge.contacts.length, 5000)
  check('a 5000-contact file loads under 3 seconds', Date.now() - hugeStart < 3000, true)

  const odd = await openClean('odd $(chars) [ü] \u0001 name.vcf', vcard('Odd'))
  check('a file name with odd characters still loads clean', isDirty(odd), false)

  const protoGroup = await openClean('proto-group.vcf', vcard('Proto Group', 'CATEGORIES:__proto__\n') + vcard('Proto Other'))
  check('a group named __proto__ parses', getCategories(protoGroup.contacts[0]).includes('__proto__'), true)
  setGroupsForSelected(protoGroup.id, [protoGroup.contacts[1].id], 'add', ['__proto__'])
  check('adding a group named __proto__ makes the file dirty', isDirty(find(protoGroup.id)), true)

  let protoParsed = null
  try {
    protoParsed = parseVCardFile(vcard('Proto Property', 'X-__proto__:value\n__proto__:value\n')).contacts[0]
  } catch {
    protoParsed = null
  }
  check('a property named __proto__ does not throw', protoParsed !== null, true)
  check(
    'an X-__proto__ property is kept as a custom field',
    protoParsed?.custom.some((c) => c.key === 'X-__proto__'),
    true
  )
  check(
    'a non-X __proto__ property is kept as an unknown line',
    protoParsed?.unknownLines.includes('__proto__:value'),
    true
  )
}

console.log('\n== export selected contacts ==')
{
  // Last section that touches the files store before the history checks, so
  // reset it first. The download stubs from the unsaved-changes section are
  // replaced with ones that capture the selected export too.
  files.set([])
  selection.set(new Map())
  history.clear()

  const { buildSelectedExport, getSelectedContacts, selectedExportFileName } = await import(
    '../src/lib/export-selected.js'
  )
  const { exportSelectedContacts } = await import('../src/lib/export-file.js')

  let lastDownload = null
  global.URL = {
    createObjectURL: (blob) => {
      lastDownload = { text: blob.text, name: '' }
      return 'blob:test'
    },
    revokeObjectURL: () => {},
  }
  global.Blob = class {
    constructor(parts) {
      this.text = String(parts[0])
    }
  }
  global.document = {
    createElement: () => ({
      set download(value) {
        lastDownload.name = value
      },
      click() {},
    }),
    body: { appendChild() {}, removeChild() {} },
  }

  const openClean = async (name, text) => {
    await loadFiles([new FakeFile(name, text)])
    return get(files).find((f) => f.name === name)
  }

  const text =
    vcard('Alpha') +
    vcard('Beta', 'BDAY:1990-01-01\n') +
    vcard('Gamma') +
    vcard('Delta', 'X-CUSTOM:keep\n') +
    vcard('Epsilon')
  const file = await openClean('Team list.vcf', text)
  const byName = new Map(file.contacts.map((c) => [c.fn, c]))
  const selectedNames = ['Delta', 'Alpha', 'Beta']
  setManySelected(
    file.id,
    selectedNames.map((name) => byName.get(name).id),
    true
  )
  const sel = get(selection).get(file.id)

  // The panel's text filter would show only Alpha; Beta and Delta stay
  // selected even though the filter hides them.
  const visible = file.contacts.filter((c) => c.fn.toLowerCase().includes('alpha'))
  check('a filter hides two selected contacts', visible.length, 1)
  check('the hidden selected contacts are still in the selection', sel.has(byName.get('Beta').id) && sel.has(byName.get('Delta').id), true)

  const plan = buildSelectedExport(file, sel)
  check('selected export count includes filter-hidden contacts', plan.count, 3)
  check('selected export canExport is true', plan.canExport, true)
  check('selected export keeps file order, not selection order', plan.contacts.map((c) => c.fn).join(','), 'Alpha,Beta,Delta')
  check('selected export file name includes the selected count', plan.fileName, 'Team list (selected 3).vcf')

  const beforeFiles = get(files)
  const beforeState = JSON.stringify(beforeFiles)
  const beforeSelection = [...get(selection).get(file.id)].join(',')
  const beforeLabels = JSON.stringify(history.labels())
  const beforeSavedRevision = file.savedRevision
  const beforeRevision = file.revision
  const beforeDirty = isDirty(file)

  lastDownload = null
  const started = exportSelectedContacts(file, sel)
  const parsed = parseVCardFile(lastDownload.text).contacts

  check('selected export reports that it started a download', started, true)
  check('selected export downloads under the selected file name', lastDownload.name, 'Team list (selected 3).vcf')
  check('selected export writes exactly the selected cards', parsed.length, 3)
  check('selected export re-parses in file order', parsed.map((c) => c.fn).join(','), 'Alpha,Beta,Delta')
  check('selected export omits unselected contacts', parsed.some((c) => c.fn === 'Gamma' || c.fn === 'Epsilon'), false)
  check('selected export is vCard 3.0', lastDownload.text.includes('VERSION:3.0') && !lastDownload.text.includes('VERSION:2.1'), true)
  check(
    'selected export re-emits unknown lines',
    lastDownload.text.includes('BDAY:1990-01-01') && lastDownload.text.includes('X-CUSTOM:keep'),
    true
  )
  check(
    'selected export re-parses to the same contacts as the source',
    plan.contacts.every((contact, i) => isIdentical(contact, parsed[i])),
    true
  )

  check('selected export leaves the files store deep-equal', JSON.stringify(get(files)), beforeState)
  check('selected export leaves the files store reference unchanged', get(files) === beforeFiles, true)
  check('selected export leaves selection unchanged', [...get(selection).get(file.id)].join(','), beforeSelection)
  check('selected export leaves history unchanged', JSON.stringify(history.labels()), beforeLabels)
  check('selected export leaves dirty state unchanged', isDirty(get(files).find((f) => f.id === file.id)), beforeDirty)
  check('selected export leaves savedRevision unchanged', get(files).find((f) => f.id === file.id).savedRevision, beforeSavedRevision)
  check('selected export leaves revision unchanged', get(files).find((f) => f.id === file.id).revision, beforeRevision)

  // A dirty file must stay dirty: this export is not a full-file save.
  batchSetField(file.id, [byName.get('Gamma').id], 'org', 'Dirty Org')
  const dirtyFile = get(files).find((f) => f.id === file.id)
  const dirtyState = JSON.stringify(get(files))
  const dirtyLabels = JSON.stringify(history.labels())
  const dirtySavedRevision = dirtyFile.savedRevision
  const dirtyRevision = dirtyFile.revision

  lastDownload = null
  check('selected export on a dirty file starts a download', exportSelectedContacts(dirtyFile, sel), true)
  check('selected export does not make a dirty file clean', isDirty(get(files).find((f) => f.id === file.id)), true)
  check(
    'selected export on a dirty file leaves savedRevision unchanged',
    get(files).find((f) => f.id === file.id).savedRevision,
    dirtySavedRevision
  )
  check(
    'selected export on a dirty file leaves revision unchanged',
    get(files).find((f) => f.id === file.id).revision,
    dirtyRevision
  )
  check('selected export on a dirty file leaves history unchanged', JSON.stringify(history.labels()), dirtyLabels)
  check('selected export on a dirty file leaves state deep-equal', JSON.stringify(get(files)), dirtyState)
  check(
    'selected export on a dirty file leaves selection unchanged',
    [...get(selection).get(file.id)].join(','),
    beforeSelection
  )

  // Empty selection: the UI hides the batch bar and disables the button, and
  // the action itself must not start a download.
  lastDownload = null
  check('empty selection does not export', exportSelectedContacts(file, []), false)
  check('empty selection starts no download', lastDownload, null)
  const emptyPlan = buildSelectedExport(file, [])
  check('empty selection has count 0', emptyPlan.count, 0)
  check('empty selection cannot export', emptyPlan.canExport, false)

  // Bad input.
  check('null contacts produce no selected contacts', getSelectedContacts(null, null).length, 0)
  check('null selected ids produce no selected contacts', getSelectedContacts(file.contacts, null).length, 0)
  check('null file builds no export', buildSelectedExport(null, null).canExport, false)
  check('exportSelectedContacts tolerates a null file', exportSelectedContacts(null, null), false)

  const pathName = selectedExportFileName('..\\evil/team?.vcf', 2)
  check('selected export filename removes path separators', !/[\\/]/.test(pathName), true)
  check('selected export filename removes Windows-forbidden characters', !/[<>:"|?*\u0000-\u001f\u007f]/.test(pathName), true)
  check('selected export filename keeps the count suffix', pathName.endsWith(' (selected 2).vcf'), true)

  const reservedName = selectedExportFileName('CON.vcf', 1)
  check(
    'selected export filename avoids reserved device names',
    /^_(con|prn|aux|nul|com[1-9]|lpt[1-9]) \(selected 1\)\.vcf$/i.test(reservedName),
    true
  )

  const reservedWithExtension = selectedExportFileName('CON.txt.vcf', 1)
  check(
    'selected export filename avoids reserved names with extensions',
    /^_con\.txt \(selected 1\)\.vcf$/i.test(reservedWithExtension),
    true
  )

  const longName = selectedExportFileName('a'.repeat(300) + '.vcf', 7)
  check('selected export filename is limited to 120 characters', longName.length <= 120, true)
  check('selected export filename keeps the .vcf extension', longName.endsWith('.vcf'), true)

  const controlName = selectedExportFileName('bad\u0001name.vcf', 1)
  check('selected export filename removes control characters', !/[\u0000-\u001f\u007f]/.test(controlName), true)

  const hugeNameStart = Date.now()
  const hugeName = selectedExportFileName('a'.repeat(1024 * 1024), 1)
  check('selected export filename handles a 1 MB name', hugeName.length <= 120, true)
  check('selected export filename handles a 1 MB name quickly', Date.now() - hugeNameStart < 2000, true)

  const oddFile = await openClean('..\\evil/team?.vcf', vcard('Odd One'))
  setManySelected(oddFile.id, [oddFile.contacts[0].id], true)
  lastDownload = null
  exportSelectedContacts(oddFile, get(selection).get(oddFile.id))
  check(
    'selected export sanitizes the downloaded file name',
    !/[\\/]/.test(lastDownload.name) && lastDownload.name.endsWith(' (selected 1).vcf'),
    true
  )

  const oddContactFile = await openClean('odd-selected.vcf', vcard('Odd <>&"\''))
  setManySelected(oddContactFile.id, [oddContactFile.contacts[0].id], true)
  lastDownload = null
  exportSelectedContacts(oddContactFile, get(selection).get(oddContactFile.id))
  check(
    'odd characters survive selected export',
    parseVCardFile(lastDownload.text).contacts[0].fn === 'Odd <>&"\'',
    true
  )

  const protoFile = await openClean(
    'proto-selected.vcf',
    vcard('Proto Selected', 'CATEGORIES:__proto__\nX-__proto__:value\n__proto__:value\n')
  )
  setManySelected(protoFile.id, [protoFile.contacts[0].id], true)
  lastDownload = null
  check(
    'a selected __proto__ contact exports',
    exportSelectedContacts(protoFile, get(selection).get(protoFile.id)),
    true
  )
  const protoParsed = parseVCardFile(lastDownload.text).contacts[0]
  check('a selected __proto__ group survives', getCategories(protoParsed).includes('__proto__'), true)
  check(
    'a selected X-__proto__ custom field survives',
    protoParsed.custom.some((c) => c.key === 'X-__proto__'),
    true
  )
  check('a selected __proto__ unknown line survives', protoParsed.unknownLines.includes('__proto__:value'), true)
  check('selected export does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  const hugeText = Array.from({ length: 5000 }, (_, i) => vcard(`Huge Selected ${i}`)).join('')
  const hugeFile = await openClean('huge-selected.vcf', hugeText)
  const hugeIds = hugeFile.contacts.map((c) => c.id)
  const hugeStart = Date.now()
  const hugePlan = buildSelectedExport(hugeFile, hugeIds)
  lastDownload = null
  const hugeStarted = exportSelectedContacts(hugeFile, hugeIds)
  check('selected export builds 5000 contacts', hugePlan.count, 5000)
  check('5000 selected contacts export in under 2 seconds', Date.now() - hugeStart < 2000, true)
  check('5000 selected contacts export starts a download', hugeStarted, true)
  check('5000 selected contacts re-parse', parseVCardFile(lastDownload.text).contacts.length, 5000)
}

console.log('\n== loadFiles: parallel reads ==')
{
  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()

  const RealReader = global.FileReader
  let activeReads = 0
  let maxActiveReads = 0
  global.FileReader = class {
    readAsArrayBuffer(file) {
      activeReads++
      maxActiveReads = Math.max(maxActiveReads, activeReads)
      setTimeout(() => {
        const bytes = new TextEncoder().encode(String(file._text ?? ''))
        this.result = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        activeReads--
        this.onload?.()
      }, file._delay ?? 0)
    }
  }

  const slow = new FakeFile('parallel-slow.vcf', vcard('Slow First'))
  slow._delay = 30
  const fast = new FakeFile('parallel-fast.vcf', vcard('Fast Second'))
  fast._delay = 0
  let loaded = []
  try {
    loaded = await loadFiles([slow, fast])
  } finally {
    global.FileReader = RealReader
  }

  check('loadFiles reads every file concurrently', maxActiveReads, 2)
  check(
    'loadFiles returns files in input order',
    loaded.map((f) => f.name).join(','),
    'parallel-slow.vcf,parallel-fast.vcf'
  )
  check(
    'loadFiles stores files in input order',
    get(files).map((f) => f.name).join(','),
    'parallel-slow.vcf,parallel-fast.vcf'
  )

  files.set([])
  activeFileId.set(null)
  history.clear()
}

console.log('\n== history: stack behavior ==')
{
  history.clear()
  check('an empty history cannot undo', history.canUndo(), false)
  check('an empty history cannot redo', history.canRedo(), false)
  check('empty labels are null', JSON.stringify(history.labels()), JSON.stringify({ undo: null, redo: null }))
  check('undo with an empty stack returns null', history.undo([]), null)
  check('redo with an empty stack returns null', history.redo([]), null)

  history.push('one', { files: [1] })
  history.push('two', { files: [2] })
  check('canUndo is true after pushes', history.canUndo(), true)
  check('labels report the top undo step', history.labels().undo, 'two')
  const firstUndo = history.undo({ files: [3] })
  check('undo returns the last pre-operation snapshot', firstUndo.snapshot.files[0], 2)
  check('undo returns the operation label', firstUndo.label, 'two')
  check('after undo, canRedo is true', history.canRedo(), true)
  check('after undo, labels report the redo step', history.labels().redo, 'two')
  const redoStep = history.redo({ files: [4] })
  check('redo returns the state captured at undo time', redoStep.snapshot.files[0], 3)
  check('redo reports the label', redoStep.label, 'two')

  history.clear()
  history.push('a', 1)
  history.push('b', 2)
  history.undo(3)
  check('a new action after undo has a redo entry first', history.canRedo(), true)
  history.push('c', 4)
  check('a new action after undo clears the redo stack', history.canRedo(), false)
  check('the new action is the top undo label', history.labels().undo, 'c')

  history.clear()
  for (let i = 0; i < 51; i++) history.push(`step ${i}`, { i })
  let undoneCount = 0
  let lastLabel = null
  while (history.canUndo()) {
    const step = history.undo({})
    if (step) {
      undoneCount++
      lastLabel = step.label
    }
  }
  check('history keeps at most 50 steps', undoneCount, 50)
  check('history drops the oldest step', lastLabel, 'step 1')

  history.clear()
  check('clear empties the undo stack', history.canUndo(), false)
  check('clear empties the redo stack', history.canRedo(), false)
}

console.log('\n== history: byte budget ==')
{
  history.clear()
  const chunk = 'x'.repeat(3 * 1024 * 1024)
  for (let i = 0; i < 25; i++) {
    history.push(`big ${i}`, [{ contacts: [{ id: `big-${i}`, raw: `${chunk}${i}` }] }])
  }

  let retained = 0
  let oldest = null
  while (history.canUndo()) {
    const step = history.undo({})
    if (step) {
      retained++
      oldest = step.label
    }
  }
  check('the byte budget drops old snapshots before the 50-step cap', retained < 25, true)
  check('the byte budget keeps the newest snapshots', oldest !== 'big 0', true)
  history.clear()
}

console.log('\n== history: keyboard shortcuts and focus ==')
{
  const key = (over = {}) =>
    history.historyShortcut({
      key: 'z',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      tagName: 'BUTTON',
      isContentEditable: false,
      ...over,
    })

  check('Ctrl+Z is undo', key({ ctrlKey: true }), 'undo')
  check('Ctrl+Shift+Z is redo', key({ ctrlKey: true, shiftKey: true }), 'redo')
  check('Ctrl+Y is redo', key({ key: 'y', ctrlKey: true }), 'redo')
  check('uppercase Ctrl+Z is undo', key({ key: 'Z', ctrlKey: true }), 'undo')
  check('Ctrl+Y with Shift is not handled', key({ key: 'y', ctrlKey: true, shiftKey: true }), null)
  check('a bare Z is not a shortcut', key({}), null)
  check('Ctrl+Alt+Z is not handled', key({ ctrlKey: true, altKey: true }), null)
  check('focus in an input keeps native text undo', key({ ctrlKey: true, tagName: 'INPUT' }), null)
  check('focus in a textarea keeps native text undo', key({ ctrlKey: true, tagName: 'TEXTAREA' }), null)
  check('focus in a select is ignored', key({ ctrlKey: true, tagName: 'SELECT' }), null)
  check('focus in a contenteditable element is ignored', key({ ctrlKey: true, isContentEditable: true }), null)
  check('focus on a button still allows undo', key({ ctrlKey: true, tagName: 'BUTTON' }), 'undo')
}

console.log('\n== history: undo and redo for every mutating operation ==')
{
  const fileStateModule = await import('../src/lib/file-state.js')

  function resetHistoryStore() {
    files.set([])
    activeFileId.set(null)
    selection.set(new Map())
    history.clear()
  }

  function stateJson() {
    return JSON.stringify(
      get(files).map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        contacts: f.contacts,
        warnings: f.warnings,
        versionsSeen: f.versionsSeen,
        revision: f.revision,
      }))
    )
  }

  async function setupHistoryFile(name, text) {
    await loadFiles([new FakeFile(name, text)])
    return get(files).find((f) => f.name === name)
  }

  const scenarios = [
    {
      name: 'loadFiles',
      label: /^Open 1 file$/,
      setup: async () => {},
      run: async () => {
        await loadFiles([new FakeFile('history-open.vcf', vcard('History Open'))])
      },
    },
    {
      name: 'createNewFile',
      label: /^New file untitled\.vcf$/,
      setup: async () => {},
      run: () => createNewFile(),
    },
    {
      name: 'closeFile',
      label: /^Close history-close\.vcf$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-close.vcf',
          vcard('Close One') + vcard('Close Two')
        )
        return { fileId: file.id }
      },
      run: ({ fileId }) => closeFile(fileId),
    },
    {
      name: 'updateContact',
      label: /^Edit contact$/,
      setup: async () => {
        const file = await setupHistoryFile('history-edit.vcf', vcard('Edit Me'))
        return { fileId: file.id, contact: file.contacts[0] }
      },
      run: ({ fileId, contact }) =>
        updateContact(fileId, contact.id, { ...contact, org: 'Changed', edited: true }),
    },
    {
      name: 'batchRemove',
      label: /^Remove 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-remove.vcf',
          vcard('Remove One') + vcard('Remove Two') + vcard('Keep One')
        )
        return { fileId: file.id, ids: file.contacts.slice(0, 2).map((c) => c.id) }
      },
      run: ({ fileId, ids }) => batchRemove(fileId, ids),
    },
    {
      name: 'batchCopyToFile',
      label: /^Copy 1 contact to history-copy-target\.vcf$/,
      setup: async () => {
        const source = await setupHistoryFile('history-copy-source.vcf', vcard('Copy One'))
        const target = await setupHistoryFile('history-copy-target.vcf', vcard('Copy Target'))
        return { source, target }
      },
      run: ({ source, target }) => batchCopyToFile(source.id, [source.contacts[0].id], target.id),
    },
    {
      name: 'batchMoveToFile',
      label: /^Move 2 contacts to history-move-target\.vcf$/,
      setup: async () => {
        const source = await setupHistoryFile(
          'history-move-source.vcf',
          vcard('Move One') + vcard('Move Two')
        )
        const target = await setupHistoryFile('history-move-target.vcf', vcard('Move Target'))
        return { source, target }
      },
      run: ({ source, target }) =>
        batchMoveToFile(source.id, source.contacts.map((c) => c.id), target.id),
    },
    {
      name: 'batchSetField',
      label: /^Set Organization on 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-batch.vcf',
          vcard('Batch One') + vcard('Batch Two')
        )
        return { fileId: file.id, ids: file.contacts.map((c) => c.id) }
      },
      run: ({ fileId, ids }) => batchSetField(fileId, ids, 'org', 'Batch Org'),
    },
    {
      name: 'setGroupsForSelected',
      label: /^Add group to 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-groups.vcf',
          vcard('Group One') + vcard('Group Two')
        )
        return { fileId: file.id, ids: file.contacts.map((c) => c.id) }
      },
      run: ({ fileId, ids }) => setGroupsForSelected(fileId, ids, 'add', ['UndoTeam']),
    },
    {
      name: 'addGroupToUngrouped',
      label: /^Add group to 2 ungrouped contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-ungrouped.vcf',
          vcard('Ungrouped One') + vcard('Ungrouped Two') + vcard('Grouped', 'CATEGORIES:Existing\n')
        )
        return { fileId: file.id }
      },
      run: ({ fileId }) => addGroupToUngrouped(fileId, 'UndoTeam'),
    },
    {
      name: 'removeMediaFields',
      label: /^Remove photos and birthdays from 2 contacts$/,
      setup: async () => {
        const photoLine = 'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQ'
        const file = await setupHistoryFile(
          'history-media.vcf',
          vcard('Media One', `BDAY:1990-01-01\n${photoLine}\n`) +
            vcard('Media Two', `BDAY:1991-02-02\n${photoLine}\n`)
        )
        return { fileId: file.id, ids: file.contacts.map((c) => c.id) }
      },
      run: ({ fileId, ids }) => removeMediaFields(fileId, ids, { photos: true, birthdays: true }),
    },
    {
      name: 'removeVendorFieldsForContacts',
      label: /^Remove vendor fields from 1 contact$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-vendor.vcf',
          vcard('Vendor One', 'X-ABUID:vendor-one\n') +
            vcard('Vendor Two', 'X-MS-ID:vendor-two\n')
        )
        return { fileId: file.id, ids: [file.contacts[0].id] }
      },
      run: ({ fileId, ids }) =>
        removeVendorFieldsForContacts(fileId, ids, new Set(['Apple|X-ABUID']), false),
    },
    {
      name: 'convertVendorFieldsForContacts',
      label: /^Convert vendor fields in 1 contact$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-convert.vcf',
          vcard('Convert One', 'item1.TEL:+1 555 0100\nitem1.X-ABLabel:_$!<Mobile>!$_\n')
        )
        return { fileId: file.id, ids: [file.contacts[0].id] }
      },
      run: ({ fileId, ids }) => convertVendorFieldsForContacts(fileId, ids, ['labels'], false),
    },
    {
      name: 'normalizePhonesForContacts',
      label: /^Normalize phone numbers in 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-phones.vcf',
          vcard('Phone One', 'TEL;TYPE=CELL:0123 456 789\n') +
            vcard('Phone Two', 'TEL;TYPE=HOME:(555) 123-4567\n')
        )
        return { fileId: file.id }
      },
      run: ({ fileId }) => normalizePhonesForContacts(fileId, null, { cleanSeparators: true }),
    },
    {
      name: 'addMissingUids',
      label: /^Add missing UIDs to 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-uid.vcf',
          vcard('No Uid One') + vcard('No Uid Two')
        )
        return { fileId: file.id }
      },
      run: ({ fileId }) => addMissingUids(fileId),
    },
    {
      name: 'createFileFromContacts',
      label: /^Create history-cleaned\.vcf$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-clean-source.vcf',
          vcard('Clean One') + vcard('Clean Two')
        )
        return { contacts: file.contacts }
      },
      run: ({ contacts }) => createFileFromContacts('history-cleaned.vcf', contacts),
    },
    {
      name: 'mergeContacts',
      label: /^Merge 2 contacts$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-merge.vcf',
          vcard('Merge One', 'EMAIL:merge@example.com\n') +
            vcard('Merge Two', 'EMAIL:merge@example.com\n')
        )
        const [primary, other] = file.contacts
        return { file, primary, other, merged: buildMerge(file.contacts, primary.id, {}) }
      },
      run: ({ file, primary, other, merged }) =>
        mergeContacts(file.id, primary.id, merged, [other.id]),
    },
    {
      name: 'removeDuplicateCopies',
      label: /^Delete 1 duplicate copy$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-duplicate-delete.vcf',
          vcard('Dup Keep', 'EMAIL:dup@example.com\n') +
            vcard('Dup Remove', 'EMAIL:dup@example.com\n')
        )
        return { file, keep: file.contacts[0], remove: file.contacts[1] }
      },
      run: ({ file, keep, remove }) =>
        removeDuplicateCopies(file.id, keep.id, [remove.id]),
    },
    {
      name: 'mergeDuplicateGroups',
      label: /^Merge 2 duplicate groups$/,
      setup: async () => {
        const file = await setupHistoryFile(
          'history-duplicate-bulk.vcf',
          vcard('Bulk A', 'EMAIL:bulk-a@example.com\n') +
            vcard('Bulk A', 'EMAIL:bulk-a@example.com\n') +
            vcard('Bulk B', 'EMAIL:bulk-b@example.com\n') +
            vcard('Bulk B', 'EMAIL:bulk-b@example.com\n')
        )
        const groups = findDuplicateGroups(file.contacts)
        const merges = groups.map((group) => ({
          primaryId: group.primaryId,
          mergedContact: buildMerge(group.contacts, group.primaryId, {}),
          removedIds: group.contactIds.filter((id) => id !== group.primaryId),
        }))
        return { file, merges, groupCount: groups.length }
      },
      run: ({ file, merges }) => mergeDuplicateGroups(file.id, merges),
    },
  ]

  const scenariosByName = new Map(scenarios.map((scenario) => [scenario.name, scenario]))
  check(
    'every registered operation has a test scenario',
    MUTATING_OPERATIONS.every((name) => scenariosByName.has(name)),
    true
  )
  check(
    'every test scenario is registered',
    scenarios.every((scenario) => MUTATING_OPERATIONS.includes(scenario.name)),
    true
  )
  check(
    'the registry has no duplicates',
    new Set(MUTATING_OPERATIONS).size,
    MUTATING_OPERATIONS.length
  )

  const nonMutatingExports = [
    'isDirty',
    'isExportUnverified',
    'shouldWarnBeforeUnload',
    'setActiveFile',
    'markExported',
    'confirmExported',
    'requestCloseFile',
    'cancelClose',
    'confirmClose',
    'countMissingUid',
    'toggleSelect',
    'setManySelected',
    'clearSelection',
    'requestDrop',
    'resolveDrop',
    'undo',
    'redo',
  ]
  const exportedFunctions = Object.keys(fileStateModule).filter(
    (name) => typeof fileStateModule[name] === 'function'
  )
  const unclassified = exportedFunctions.filter(
    (name) => !MUTATING_OPERATIONS.includes(name) && !nonMutatingExports.includes(name)
  )
  check('every exported file-state function is classified', unclassified.join(',') || 'none', 'none')
  check(
    'every registered operation exists as an export',
    MUTATING_OPERATIONS.every((name) => typeof fileStateModule[name] === 'function'),
    true
  )

  for (const scenario of scenarios) {
    resetHistoryStore()
    const context = await scenario.setup()
    history.clear()
    const before = stateJson()
    await scenario.run(context)
    const after = stateJson()
    const label = history.labels().undo

    check(`${scenario.name}: one undo step is available`, history.canUndo(), true)
    check(`${scenario.name}: the label names the action`, scenario.label.test(label ?? ''), true)
    const undone = undo()
    check(`${scenario.name}: undo reports the label`, undone?.label, label)
    check(`${scenario.name}: undo restores the exact prior state`, stateJson(), before)
    check(`${scenario.name}: undo consumes exactly one step`, history.canUndo(), false)
    check(`${scenario.name}: redo is available`, history.canRedo(), true)
    redo()
    check(`${scenario.name}: redo restores the exact post-operation state`, stateJson(), after)
  }
}

console.log('\n== history: memory sharing and speed ==')
{
  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()

  const cards = []
  for (let i = 0; i < 5000; i++) cards.push(vcard(`History Person ${i}`))
  await loadFiles([new FakeFile('history-5000.vcf', cards.join(''))])
  const file = get(files).find((f) => f.name === 'history-5000.vcf')
  history.clear()

  const beforeContacts = file.contacts
  const editedIndex = 2500
  const editedContact = beforeContacts[editedIndex]
  const start = Date.now()
  updateContact(file.id, editedContact.id, { ...editedContact, org: 'Undo Org', edited: true })
  const afterEdit = get(files).find((f) => f.id === file.id)

  check('an edit replaces exactly one contact object', afterEdit.contacts.filter((c, i) => c !== beforeContacts[i]).length, 1)
  check(
    'the other 4999 contacts stay the same objects',
    afterEdit.contacts.every((c, i) => i === editedIndex || c === beforeContacts[i]),
    true
  )

  undo()
  const restored = get(files).find((f) => f.id === file.id)
  check('undo returns the exact prior contacts array', restored.contacts, beforeContacts)
  check('undo returns the exact prior edited contact object', restored.contacts[editedIndex], editedContact)
  check('undo restores the edited field', restored.contacts[editedIndex].org, '')
  check('undo of one edit in 5000 contacts is fast', Date.now() - start < 2000, true)

  redo()
  const redone = get(files).find((f) => f.id === file.id)
  check('redo restores the edited field', redone.contacts[editedIndex].org, 'Undo Org')
  check('redo keeps every untouched contact object', redone.contacts.every((c, i) => i === editedIndex || c === beforeContacts[i]), true)
}

console.log('\n== history: selection, active file and close restore ==')
{
  function reset() {
    files.set([])
    activeFileId.set(null)
    selection.set(new Map())
    history.clear()
  }

  async function open(name, text) {
    await loadFiles([new FakeFile(name, text)])
    return get(files).find((f) => f.name === name)
  }

  reset()
  const selectFile = await open('history-selection.vcf', vcard('Sel A') + vcard('Sel B'))
  history.clear()
  const [selA, selB] = selectFile.contacts
  toggleSelect(selectFile.id, selA.id)
  toggleSelect(selectFile.id, selB.id)
  batchRemove(selectFile.id, [selA.id])
  check('the removed id is still selected before undo', get(selection).get(selectFile.id)?.has(selA.id), true)
  undo()
  check('undo keeps a selected id that exists again', get(selection).get(selectFile.id)?.has(selA.id), true)
  check('undo keeps the other selected id', get(selection).get(selectFile.id)?.has(selB.id), true)
  redo()
  check('redo drops a selected id that no longer exists', get(selection).get(selectFile.id)?.has(selA.id), false)
  check('redo keeps a selected id that still exists', get(selection).get(selectFile.id)?.has(selB.id), true)

  reset()
  await loadFiles([new FakeFile('history-active-first.vcf', vcard('Active First'))])
  const firstFile = get(files)[0]
  await loadFiles([new FakeFile('history-active-second.vcf', vcard('Active Second'))])
  check('opening a second file keeps the first active', get(activeFileId), firstFile.id)
  undo()
  check('undoing the open removes the second file', get(files).some((f) => f.name === 'history-active-second.vcf'), false)
  check('undoing the open keeps the active file valid', get(activeFileId), firstFile.id)
  undo()
  check('undoing the last open leaves no files', get(files).length, 0)
  check('undoing the last open clears the active file', get(activeFileId), null)

  reset()
  const closeFileToRestore = await open(
    'history-close-restore.vcf',
    vcard('Restore One') + vcard('Restore Two')
  )
  const closeBefore = JSON.stringify(get(files))
  history.clear()
  closeFile(closeFileToRestore.id)
  check('close removes the file', get(files).length, 0)
  undo()
  check('undo close restores the file', get(files).length, 1)
  check(
    'undo close restores the contacts exactly',
    JSON.stringify(get(files).map((f) => f.contacts)),
    JSON.stringify(JSON.parse(closeBefore).map((f) => f.contacts))
  )

  reset()
  const dirtyFile = await open('history-dirty.vcf', vcard('Dirty Person'))
  const currentDirty = () => get(files).find((f) => f.id === dirtyFile.id)
  history.clear()
  check('the opened file starts clean', isDirty(currentDirty()), false)
  updateContact(dirtyFile.id, dirtyFile.contacts[0].id, {
    ...dirtyFile.contacts[0],
    org: 'Dirty Org',
    edited: true,
  })
  check('the edit makes the file dirty', isDirty(currentDirty()), true)
  const undone = undo()
  check('undo restores the clean state', isDirty(currentDirty()), false)
  check('undo of an edit reports a label', typeof undone?.label, 'string')
  redo()
  check('redo makes the file dirty again', isDirty(currentDirty()), true)
}

console.log('\n== history: no-op operations and bad input ==')
{
  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()

  await loadFiles([
    new FakeFile(
      'history-noop.vcf',
      vcard('Noop Person', 'CATEGORIES:Team\nUID:noop-uid\n')
    ),
  ])
  const noopFile = get(files).find((f) => f.name === 'history-noop.vcf')
  history.clear()
  check(
    'an unchanged group operation reports no change',
    setGroupsForSelected(noopFile.id, [noopFile.contacts[0].id], 'add', ['team']),
    0
  )
  check('a no-op group operation creates no undo step', history.canUndo(), false)
  batchRemove(noopFile.id, ['missing-contact-id'])
  check('removing a missing id creates no undo step', history.canUndo(), false)
  check(
    'repairing a file that already has UIDs creates no undo step',
    addMissingUids(noopFile.id) === 0 && history.canUndo() === false,
    true
  )

  history.clear()
  const rawOnly = noopFile.contacts[0]
  check(
    'a raw-only edit reports no change',
    updateContact(noopFile.id, rawOnly.id, { ...rawOnly, raw: `${rawOnly.raw}\n` }),
    false
  )
  check('a raw-only edit creates no undo step', history.canUndo(), false)

  history.clear()
  check('file-state undo with no history returns null', undo(), null)
  check('file-state redo with no history returns null', redo(), null)

  history.clear()
  history.push('', null)
  check('an empty label gets a readable fallback', history.labels().undo, 'Change')
  check('undo tolerates a null snapshot', history.undo(null).snapshot, null)

  history.clear()
  const hugeContact = plainContact({
    id: 'history-huge',
    fn: 'Huge',
    note: 'A'.repeat(1000000),
  })
  history.push('Huge edit', [hugeContact])
  const hugeStart = Date.now()
  const hugeStep = history.undo(null)
  check('a 1 MB contact snapshot is restored without throwing', hugeStep.snapshot[0].note.length, 1000000)
  check('a 1 MB history snapshot is fast', Date.now() - hugeStart < 2000, true)

  history.clear()
  const oddLabel = 'Odd \u0000 \u202E "quote" \\ 😀'
  history.push(oddLabel, { group: '__proto__', line: 'X-__proto__:value' })
  check('an odd label survives the round trip', history.undo(null).label, oddLabel)
  check(
    '__proto__ in a snapshot does not pollute Object.prototype',
    Object.prototype.polluted === undefined,
    true
  )
  check('Object.prototype is still the real prototype', Object.getPrototypeOf({}), Object.prototype)

  files.set([])
  activeFileId.set(null)
  history.clear()
  await loadFiles([new FakeFile('history-empty.vcf', '')])
  check('an empty file opens without contacts', get(files)[0].contacts.length, 0)
  undo()
  check('undoing an empty file open restores the empty file list', get(files).length, 0)

  files.set([])
  activeFileId.set(null)
  history.clear()
  await loadFiles([
    new FakeFile(
      'history-proto-group.vcf',
      vcard('Proto One') + vcard('Proto Two', 'CATEGORIES:__proto__\n')
    ),
  ])
  const protoFile = get(files).find((f) => f.name === 'history-proto-group.vcf')
  history.clear()
  addGroupToUngrouped(protoFile.id, '__proto__')
  check('adding a __proto__ group is undoable', history.canUndo(), true)
  undo()
  const protoUndone = get(files).find((f) => f.id === protoFile.id)
  check(
    'undo removes the __proto__ group from the ungrouped contact',
    getCategories(protoUndone.contacts.find((c) => c.fn === 'Proto One')).length,
    0
  )
  redo()
  check(
    'redo of a __proto__ group does not pollute Object.prototype',
    Object.prototype.polluted === undefined,
    true
  )
}

console.log('\n== media: birthday forms ==')
{
  const withLines = (...lines) => plainContact({ unknownLines: lines })
  const birthdayOf = (value) => getBirthday(withLines(`BDAY:${value}`))

  check('BDAY YYYY-MM-DD is a date', birthdayOf('1990-01-01').kind, 'date')
  check('BDAY YYYY-MM-DD keeps its value', birthdayOf('1990-01-01').canonical, '1990-01-01')
  check('BDAY YYYYMMDD is a date', birthdayOf('19900215').kind, 'date')
  check('BDAY YYYYMMDD is normalized', birthdayOf('19900215').canonical, '1990-02-15')
  check('BDAY --MM-DD has no year', birthdayOf('--03-07').kind, 'noyear')
  check('BDAY --MM-DD keeps its value', birthdayOf('--03-07').canonical, '--03-07')
  check('BDAY --MM-DD shows no year', birthdayOf('--03-07').display, '03-07 (no year)')
  check('BDAY --MMDD has no year', birthdayOf('--0409').kind, 'noyear')
  check('BDAY --MMDD is normalized', birthdayOf('--0409').canonical, '--04-09')
  check('1604-MM-DD is the no-year placeholder', birthdayOf('1604-05-11').kind, 'noyear')
  check('1604-MM-DD is normalized to --MM-DD', birthdayOf('1604-05-11').canonical, '--05-11')
  check('1604MMDD is the no-year placeholder', birthdayOf('16040511').kind, 'noyear')
  check('a time part is unusual', birthdayOf('1985-06-13T09:00:00Z').kind, 'unusual')
  check(
    'an unusual birthday is shown as read-only text',
    birthdayOf('1985-06-13T09:00:00Z').display,
    'Birthday (unusual format): 1985-06-13T09:00:00Z'
  )
  check('an unknown birthday form is unusual', birthdayOf('June 13').kind, 'unusual')
  check('30 February is unusual', birthdayOf('1990-02-30').kind, 'unusual')
  check('29 February in 1900 is unusual', birthdayOf('1900-02-29').kind, 'unusual')
  check('29 February in 2000 is a date', birthdayOf('2000-02-29').kind, 'date')
  check('29 February without a year is allowed', birthdayOf('--02-29').kind, 'noyear')
  check('30 February without a year is unusual', birthdayOf('--02-30').kind, 'unusual')
  check('a grouped BDAY is read', getBirthday(withLines('item1.BDAY:1990-01-01')).canonical, '1990-01-01')
  check('a BDAY with parameters is read', getBirthday(withLines('BDAY;VALUE=date:19900101')).canonical, '1990-01-01')
  check('a lowercase bday is read', getBirthday(withLines('bday:1990-01-01')).kind, 'date')
  check('a BDAY line with odd spaces still parses', getBirthday(withLines('  BDAY:1990-01-01  ')).canonical, '1990-01-01')
  check('a contact with no BDAY is none', getBirthday(plainContact()).kind, 'none')
  check('an empty BDAY value is unusual', getBirthday(withLines('BDAY:')).kind, 'unusual')
  check('getBirthday tolerates null input', getBirthday(null).kind, 'none')
  check('a BDAY named __proto__ does not throw', getBirthday(withLines('__proto__.BDAY:1990-01-01')).kind, 'date')

  check('1990-02-30 is not a valid birthday value', isValidBirthdayValue('1990-02-30'), false)
  check('2000-02-29 is a valid birthday value', isValidBirthdayValue('2000-02-29'), true)
  check('--02-29 is a valid no-year value', isValidBirthdayValue('--02-29'), true)
  check('an empty birthday value is not valid', isValidBirthdayValue(''), false)
  check('a 1 MB birthday value is rejected quickly', isValidBirthdayValue('1'.repeat(1000000)), false)
  check('a date input becomes --MM-DD when no year is ticked', birthdayValueFromInput('1992-02-29', true), '--02-29')
  check('a date input stays YYYY-MM-DD when a year is kept', birthdayValueFromInput('1992-02-29', false), '1992-02-29')
  check('an empty date input stays empty', birthdayValueFromInput('', true), '')
  check('an invalid date input stays empty', birthdayValueFromInput('not-a-date', false), '')
}

console.log('\n== media: birthday write / remove ==')
{
  const original = plainContact({
    unknownLines: ['UID:keep-me', 'BDAY:1990-01-01', 'item1.BDAY:1991-02-02', 'NOTE:keep this'],
  })
  const updated = setBirthday(original, '2000-02-29')
  check('setBirthday writes exactly one BDAY line', updated.unknownLines.filter((l) => getPropertyName(l) === 'BDAY').length, 1)
  check('setBirthday writes the canonical value', updated.unknownLines.includes('BDAY:2000-02-29'), true)
  check('setBirthday removes every old BDAY line', updated.unknownLines.some((l) => l.includes('1990-01-01') || l.includes('1991-02-02')), false)
  check('setBirthday keeps unrelated lines', updated.unknownLines.includes('UID:keep-me') && updated.unknownLines.includes('NOTE:keep this'), true)
  check('setBirthday does not mutate the original', original.unknownLines.length, 4)
  check('setBirthday writes --MM-DD for no year', setBirthday(plainContact(), '--03-07').unknownLines[0], 'BDAY:--03-07')
  check('setBirthday turns the 1604 placeholder into --MM-DD', setBirthday(plainContact(), '1604-05-11').unknownLines[0], 'BDAY:--05-11')
  check('setBirthday rejects 30 February', setBirthday(original, '1990-02-30') === original, true)
  check('setBirthday rejects an empty value', setBirthday(original, '') === original, true)
  check('setBirthday tolerates null input', setBirthday(null, '1990-01-01'), null)

  const removed = removeBirthday(updated)
  check('removeBirthday removes the BDAY line', removed.unknownLines.some((l) => getPropertyName(l) === 'BDAY'), false)
  check('removeBirthday keeps unrelated lines', removed.unknownLines.includes('UID:keep-me'), true)
  check('removeBirthday does not mutate the input', updated.unknownLines.includes('BDAY:2000-02-29'), true)
  const noBirthday = plainContact({ unknownLines: ['UID:only'] })
  check('removeBirthday returns the same object when there is no BDAY', removeBirthday(noBirthday) === noBirthday, true)
  check('removeBirthday tolerates null input', removeBirthday(null), null)
}

const mediaFixture = parseVCardFile(readFileSync(new NodeURL('../examples/media.vcf', import.meta.url), 'utf8')).contacts
const fixtureJpeg = Buffer.from(mediaFixture.find((c) => c.fn === 'Grace JPEG').unknownLines.find((line) => line.startsWith('PHOTO:') || line.startsWith('PHOTO;')).split(':')[1], 'base64')
const fixturePng = Buffer.from(mediaFixture.find((c) => c.fn === 'Heidi PNG').unknownLines.find((line) => line.startsWith('PHOTO:')).split(',')[1], 'base64')

console.log('\n== media: photo forms and safety ==')
{
  const jpeg = fixtureJpeg
  const png = fixturePng
  const gif = new TextEncoder().encode('GIF89a......')
  const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')
  const b64 = (bytes) => Buffer.from(bytes).toString('base64')
  const photoOf = (line) => getPhotoInfo(plainContact({ unknownLines: [line] }))

  check('JPEG magic bytes are recognized', detectImageType(jpeg), 'JPEG')
  check('PNG magic bytes are recognized', detectImageType(png), 'PNG')
  check('GIF magic bytes are recognized', detectImageType(gif), 'GIF')
  check('WebP magic bytes are recognized', detectImageType(webp), 'WebP')
  check('SVG is not an image type', detectImageType(svg), '')
  check('HTML is not an image type', detectImageType(new TextEncoder().encode('<html>')), '')
  check('empty bytes have no image type', detectImageType(new Uint8Array()), '')
  check('JPEG is a supported upload type', isUploadImageType('JPEG'), true)
  check('PNG is a supported upload type', isUploadImageType('PNG'), true)
  check('WebP is a supported upload type', isUploadImageType('WebP'), true)
  check('GIF is not a supported upload type', isUploadImageType('GIF'), false)

  const v21 = photoOf(`PHOTO;ENCODING=BASE64;JPEG:${b64(jpeg)}`)
  check('a vCard 2.1 PHOTO is embedded', v21.kind, 'embedded')
  check('a vCard 2.1 PHOTO is detected by its bytes', v21.type, 'JPEG')
  check('a vCard 2.1 PHOTO reports its size', v21.display, `Photo: JPEG, ${jpeg.length} B`)
  check('a vCard 2.1 PHOTO exposes its bytes for a thumbnail', v21.bytes.length, jpeg.length)

  const v30 = photoOf(`PHOTO;ENCODING=b;TYPE=JPEG:${b64(jpeg)}`)
  check('a vCard 3.0 PHOTO is embedded', v30.kind, 'embedded')
  check('a vCard 3.0 PHOTO is detected by its bytes', v30.type, 'JPEG')

  const v40 = photoOf(`PHOTO:data:image/png;base64,${b64(png)}`)
  check('a vCard 4.0 data URI is embedded', v40.kind, 'embedded')
  check('a vCard 4.0 data URI is detected by its bytes', v40.type, 'PNG')

  const link = photoOf('PHOTO;VALUE=uri:https://example.com/a.jpg')
  check('a VALUE=uri PHOTO is a link', link.kind, 'link')
  check('a link is never loaded', link.display, 'Linked photo (not loaded)')
  check('a link exposes no image bytes', link.bytes, null)
  check('a bare http PHOTO is a link', photoOf('PHOTO:http://example.com/a.jpg').kind, 'link')

  check('a grouped PHOTO is embedded', photoOf(`item1.PHOTO;ENCODING=b;TYPE=JPEG:${b64(jpeg)}`).kind, 'embedded')
  check('a lowercase photo is embedded', photoOf(`photo;encoding=b;type=jpeg:${b64(jpeg)}`).kind, 'embedded')
  check('invalid base64 is rejected', photoOf('PHOTO;ENCODING=b;TYPE=JPEG:not-base64!!').kind, 'invalid')
  check('invalid base64 shows the fixed message', photoOf('PHOTO;ENCODING=b;TYPE=JPEG:not-base64!!').display, 'Photo cannot be shown.')
  check('non-image bytes are rejected', photoOf(`PHOTO;ENCODING=b;TYPE=JPEG:${b64(new TextEncoder().encode('hello'))}`).kind, 'invalid')
  check('SVG declared as JPEG is rejected by its bytes', photoOf(`PHOTO;ENCODING=b;TYPE=JPEG:${b64(svg)}`).kind, 'invalid')
  check('an SVG data URI is rejected', photoOf(`PHOTO:data:image/svg+xml;base64,${b64(svg)}`).kind, 'invalid')
  check('a link is not treated as embedded data', photoOf('PHOTO;VALUE=uri:https://example.com/a.svg').bytes, null)
  check('an empty PHOTO value is invalid', photoOf('PHOTO:').kind, 'invalid')
  check('a contact with no PHOTO is none', getPhotoInfo(plainContact()).kind, 'none')
  check('getPhotoInfo tolerates null input', getPhotoInfo(null).kind, 'none')
  check('a __proto__ PHOTO line does not throw', photoOf('__proto__.PHOTO:data:image/png;base64,' + b64(png)).kind, 'embedded')
  check(
    'odd characters in a birthday do not throw',
    getBirthday(plainContact({ unknownLines: ['BDAY:\u0000\u202E"\\😀'] })).kind,
    'unusual'
  )
  check('odd characters in a photo value do not throw', photoOf('PHOTO:data:image/png;base64,@@\u0000@@').kind, 'invalid')

  const huge = photoOf(`PHOTO;ENCODING=b;TYPE=JPEG:${'A'.repeat(MAX_DISPLAY_PHOTO_BYTES * 2)}`)
  check('a photo over the display limit is rejected', huge.kind, 'invalid')
  const oneMb = photoOf(`PHOTO;ENCODING=b;TYPE=JPEG:${'A'.repeat(1000000)}`)
  check('a 1 MB photo line is handled without throwing', oneMb.kind, 'invalid')
}

console.log('\n== media: photo write / remove / round trip ==')
{
  const jpeg = fixtureJpeg
  const png = fixturePng
  const original = plainContact({
    unknownLines: ['UID:keep-me', 'PHOTO;ENCODING=b;TYPE=JPEG:old', 'item1.PHOTO:old2', 'NOTE:keep this'],
  })
  const updated = setPhoto(original, jpeg)
  check('setPhoto writes exactly one PHOTO line', updated.unknownLines.filter((l) => getPropertyName(l) === 'PHOTO').length, 1)
  check('setPhoto writes the required 3.0 line', updated.unknownLines.some((l) => l.startsWith('PHOTO;ENCODING=b;TYPE=JPEG:')), true)
  check('setPhoto removes every old PHOTO line', updated.unknownLines.some((l) => l.includes('old')), false)
  check('setPhoto keeps unrelated lines', updated.unknownLines.includes('UID:keep-me') && updated.unknownLines.includes('NOTE:keep this'), true)
  check('setPhoto does not mutate the original', original.unknownLines.length, 4)
  check('setPhoto rejects PNG bytes', setPhoto(original, png) === original, true)
  check('setPhoto rejects empty bytes', setPhoto(original, new Uint8Array()) === original, true)
  check('setPhoto tolerates null input', setPhoto(null, jpeg), null)

  const info = getPhotoInfo(updated)
  check('the written photo is readable', info.kind, 'embedded')
  check('the written photo is detected as JPEG', info.type, 'JPEG')
  check('the written photo keeps every byte', info.byteLength, jpeg.length)

  const removed = removePhoto(updated)
  check('removePhoto removes the PHOTO line', removed.unknownLines.some((l) => getPropertyName(l) === 'PHOTO'), false)
  check('removePhoto keeps unrelated lines', removed.unknownLines.includes('NOTE:keep this'), true)
  check('removePhoto does not mutate the input', updated.unknownLines.some((l) => getPropertyName(l) === 'PHOTO'), true)
  const noPhoto = plainContact({ unknownLines: ['UID:only'] })
  check('removePhoto returns the same object when there is no PHOTO', removePhoto(noPhoto) === noPhoto, true)
  check('removePhoto tolerates null input', removePhoto(null), null)

  const both = setPhoto(setBirthday(plainContact({ unknownLines: ['UID:round-trip', 'NOTE:keep me'] }), '1990-01-01'), jpeg)
  const text = serializeVCardFile([both])
  check('the export contains the birthday line', text.includes('BDAY:1990-01-01'), true)
  check('the export contains the photo line', text.includes('PHOTO;ENCODING=b;TYPE=JPEG:'), true)
  check('the base64 photo line is folded', text.split('\r\n').some((line) => line.startsWith(' ')), true)
  check('no exported line is over 75 characters', text.split('\r\n').every((line) => line.length <= 75), true)

  const { contacts: reparsed } = parseVCardFile(text)
  const roundTripped = reparsed[0]
  check('the birthday survives export and re-parse', getBirthday(roundTripped).canonical, '1990-01-01')
  check('the photo survives export and re-parse', getPhotoInfo(roundTripped).type, 'JPEG')
  check('the photo bytes survive export and re-parse', getPhotoInfo(roundTripped).byteLength, jpeg.length)
  check('unrelated lines survive export and re-parse', roundTripped.note, 'keep me')
  check('the round trip adds no second photo line', roundTripped.unknownLines.filter((l) => getPropertyName(l) === 'PHOTO').length, 1)
  check('the round trip adds no second birthday line', roundTripped.unknownLines.filter((l) => getPropertyName(l) === 'BDAY').length, 1)
}

console.log('\n== media: count and store removal ==')
{
  const photoLine = `PHOTO;ENCODING=b;TYPE=JPEG:${fixtureJpeg.toString('base64')}`
  const contacts = [
    plainContact({ id: 'm1', unknownLines: [`BDAY:1990-01-01`, photoLine] }),
    plainContact({ id: 'm2', unknownLines: ['BDAY:1991-02-02'] }),
    plainContact({ id: 'm3', unknownLines: [photoLine] }),
    plainContact({ id: 'm4', unknownLines: ['UID:plain'] }),
  ]
  check('countMediaRemovals counts photos', countMediaRemovals(contacts, { photos: true }), 2)
  check('countMediaRemovals counts birthdays', countMediaRemovals(contacts, { birthdays: true }), 2)
  check('countMediaRemovals counts the union once per contact', countMediaRemovals(contacts, { photos: true, birthdays: true }), 3)
  check('countMediaRemovals with nothing ticked is zero', countMediaRemovals(contacts, {}), 0)
  check('countMediaRemovals tolerates null contacts', countMediaRemovals(null, { photos: true }), 0)
  check('countMediaRemovals tolerates null options', countMediaRemovals(contacts, null), 0)

  const many = Array.from({ length: 5000 }, (_, i) =>
    plainContact({ id: `many-${i}`, unknownLines: i % 2 === 0 ? ['BDAY:1990-01-01'] : [] })
  )
  const manyStart = Date.now()
  check('countMediaRemovals scans 5000 contacts', countMediaRemovals(many, { birthdays: true }), 2500)
  check('countMediaRemovals is fast with 5000 contacts', Date.now() - manyStart < 2000, true)

  const fixture = parseVCardFile(readFileSync(new NodeURL('../examples/media.vcf', import.meta.url), 'utf8'))
  const fixtureBirthdays = fixture.contacts.map((c) => getBirthday(c).kind)
  const fixturePhotos = fixture.contacts.map((c) => getPhotoInfo(c).kind)
  check('the media fixture has twelve contacts', fixture.contacts.length, 12)
  check('the media fixture identifies its malformed photo', fixture.warnings.length === 1 &&
    /Contact .*PHOTO.*Base64/.test(fixture.warnings[0]))
  check('the media fixture covers two full birthdays', fixtureBirthdays.filter((k) => k === 'date').length, 2)
  check('the media fixture covers three no-year birthdays', fixtureBirthdays.filter((k) => k === 'noyear').length, 3)
  check('the media fixture covers an unusual birthday', fixtureBirthdays.filter((k) => k === 'unusual').length, 1)
  check('the media fixture covers three embedded photos', fixturePhotos.filter((k) => k === 'embedded').length, 3)
  check('the media fixture covers a linked photo', fixturePhotos.filter((k) => k === 'link').length, 1)
  check('the media fixture covers two rejected photos', fixturePhotos.filter((k) => k === 'invalid').length, 2)

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  const storeText =
    vcard('Media One', `BDAY:1990-01-01\n${photoLine}\nEMAIL:one@example.com\n`) +
    vcard('Media Two', 'BDAY:1991-02-02\nEMAIL:two@example.com\n') +
    vcard('Media Keep', `BDAY:1992-03-03\n${photoLine}\n`)
  await loadFiles([new FakeFile('media-store.vcf', storeText)])
  const storeFile = get(files).find((f) => f.name === 'media-store.vcf')
  const [one, two, keep] = storeFile.contacts
  const rawOne = one.raw
  history.clear()
  let notifications = 0
  const unsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const changed = removeMediaFields(storeFile.id, [one.id, two.id], { photos: true, birthdays: true })
  unsubscribe()
  const after = get(files).find((f) => f.id === storeFile.id)
  const afterOne = after.contacts.find((c) => c.id === one.id)
  const afterTwo = after.contacts.find((c) => c.id === two.id)
  const afterKeep = after.contacts.find((c) => c.id === keep.id)

  check('removeMediaFields reports the changed contact count', changed, 2)
  check('removeMediaFields performs one files update', notifications, 1)
  check('removeMediaFields removes the selected photo', getPhotoInfo(afterOne).kind, 'none')
  check('removeMediaFields removes the selected birthday', getBirthday(afterOne).kind, 'none')
  check('removeMediaFields removes the second birthday', getBirthday(afterTwo).kind, 'none')
  check('removeMediaFields marks changed contacts edited', afterOne.edited === true && afterTwo.edited === true, true)
  check('removeMediaFields keeps the original raw snapshot', afterOne.raw, rawOne)
  check('removeMediaFields keeps unrelated fields', afterOne.email[0]?.value, 'one@example.com')
  check('removeMediaFields leaves unselected contacts as the same object', afterKeep, keep)
  check('removeMediaFields leaves unselected photos alone', getPhotoInfo(afterKeep).kind, 'embedded')
  check('removeMediaFields makes the file dirty', isDirty(after), true)
  check('removeMediaFields creates one undo step', history.canUndo(), true)
  undo()
  const undone = get(files).find((f) => f.id === storeFile.id)
  check('undo restores the removed photo', getPhotoInfo(undone.contacts.find((c) => c.id === one.id)).kind, 'embedded')
  check('undo restores the removed birthday', getBirthday(undone.contacts.find((c) => c.id === one.id)).kind, 'date')
  redo()
  const redone = get(files).find((f) => f.id === storeFile.id)
  check('redo removes the photo again', getPhotoInfo(redone.contacts.find((c) => c.id === one.id)).kind, 'none')

  check('removeMediaFields with no fields selected changes nothing', removeMediaFields(storeFile.id, [keep.id], {}), 0)
  check('removeMediaFields with no ids changes nothing', removeMediaFields(storeFile.id, [], { photos: true }), 0)
  check('removeMediaFields ignores an unknown file', removeMediaFields('missing-file', [one.id], { photos: true }), 0)
  check('removeMediaFields tolerates a null options object', removeMediaFields(storeFile.id, [keep.id], null), 0)

  const protoFile = await (async () => {
    await loadFiles([new FakeFile('media-proto.vcf', vcard('Proto Media', '__proto__.BDAY:1990-01-01\n__proto__.PHOTO:data:image/png;base64,AAAA\n'))])
    return get(files).find((f) => f.name === 'media-proto.vcf')
  })()
  const protoChanged = removeMediaFields(protoFile.id, [protoFile.contacts[0].id], { photos: true, birthdays: true })
  check('removeMediaFields handles __proto__ lines', protoChanged, 1)
  check('removeMediaFields does not pollute Object.prototype', Object.prototype.polluted === undefined, true)
}

console.log('\n== vendor fields: recognition and scanning ==')
{
  const vendorText = readFileSync(new NodeURL('../examples/vendors.vcf', import.meta.url), 'utf8')
  const parsed = parseVCardFile(vendorText)
  const contacts = parsed.contacts
  const scan = scanVendorFields(contacts)
  const [alice, bob, carol, dan] = contacts

  check('vendors fixture has four contacts', contacts.length, 4)
  check('vendors fixture has no parse warnings', parsed.warnings.length, 0)

  check('detectVendor recognizes Apple X-ABUID', detectVendor('X-ABUID'), 'Apple')
  check('detectVendor recognizes Apple X-APPLE-', detectVendor('x-apple-uid'), 'Apple')
  check(
    'detectVendor recognizes Apple X-ADDRESSBOOKSERVER-',
    detectVendor('x-addressbookserver-member'),
    'Apple'
  )
  check('detectVendor recognizes Android X-ANDROID-', detectVendor('X-ANDROID-CUSTOM'), 'Android')
  check('detectVendor recognizes Apple X-PHONETIC-', detectVendor('x-phonetic-first-name'), 'Apple')
  check('detectVendor recognizes Microsoft X-MS-', detectVendor('X-MS-IMADDRESS'), 'Microsoft')
  check('detectVendor recognizes Evolution', detectVendor('X-EVOLUTION-ANNIVERSARY'), 'Evolution')
  check('detectVendor recognizes KDE', detectVendor('X-KADDRESSBOOK-BIRTHDAY'), 'KDE')
  check('detectVendor recognizes Mozilla', detectVendor('X-MOZILLA-HTML'), 'Mozilla')
  check('detectVendor recognizes WhatsApp', detectVendor('X-WA-ID'), 'WhatsApp')
  check('detectVendor leaves an unknown X- field unknown', detectVendor('X-UNKNOWN-THING'), UNKNOWN_VENDOR)
  check('detectVendor ignores a standard property', detectVendor('TEL'), '')

  check('Apple fields are grouped under Apple', scan.get('Apple')?.has('X-ABUID'), true)
  check('Apple labels are listed', scan.get('Apple')?.has('X-ABLABEL'), true)
  check('Android fields are grouped under Android', scan.get('Android')?.has('X-ANDROID-CUSTOM'), true)
  check('Android phonetic fields are listed', scan.get('Android')?.has('X-PHONETIC-FIRST-NAME'), true)
  check('Microsoft fields are grouped under Microsoft', scan.get('Microsoft')?.has('X-MS-IMADDRESS'), true)
  check('the unknown vendor group is named exactly', UNKNOWN_VENDOR, 'Unknown (vendor not recognized)')
  check('an unrecognized X- field is listed as unknown', scan.get(UNKNOWN_VENDOR)?.has('X-SUPERAPP-ID'), true)
  check('an X-__proto__ field is listed as unknown', scan.get(UNKNOWN_VENDOR)?.has('X-__PROTO__'), true)

  const standardNames = [
    'VERSION', 'FN', 'N', 'ORG', 'TITLE', 'NOTE', 'TEL', 'EMAIL', 'ADR', 'URL',
    'UID', 'CATEGORIES', 'BDAY', 'PHOTO', 'REV', 'PRODID', 'KIND', 'MEMBER',
    'NICKNAME', 'ROLE', 'GEO', 'TZ', 'LOGO', 'SOUND', 'KEY',
  ]
  check(
    'standard properties are never listed',
    [...scan.values()].every((props) => standardNames.every((name) => !props.has(name))),
    true
  )

  const apple = scan.get('Apple')
  check('X-ABUID line count is one', apple.get('X-ABUID')?.lines, 1)
  check('X-ABUID contact count is one', apple.get('X-ABUID')?.contacts, 1)
  check('the modeled and grouped X-ABLabel lines are both counted', apple.get('X-ABLABEL')?.lines, 2)
  check('samples are capped at three', apple.get('X-ABLABEL')?.samples.length <= 3, true)
  check('group prefixes are counted as one extra entry', scan.get(UNKNOWN_VENDOR)?.has(GROUP_PREFIX_ENTRY), true)
  check('the group-prefix entry counts every prefixed line', scan.get(UNKNOWN_VENDOR)?.get(GROUP_PREFIX_ENTRY)?.lines, 3)
  check(
    'the group-prefix samples name the prefixes',
    scan.get(UNKNOWN_VENDOR)?.get(GROUP_PREFIX_ENTRY)?.samples.includes('item2.'),
    true
  )

  const many = plainContact({
    custom: ['A', 'B', 'C', 'D'].map((letter) => ({
      id: `x-${letter}`,
      key: `X-MOZILLA-${letter}`,
      value: `value-${letter}`,
    })),
  })
  const manyScan = scanVendorFields([many]).get('Mozilla')
  check('the scan aggregates several fields of one vendor', manyScan.size, 4)
  check('the scan keeps at most three samples', manyScan.get('X-MOZILLA-A')?.samples.length, 1)
  const manyLines = manyScan.get('X-MOZILLA-A')
  check('the scan samples the first values', manyLines?.samples[0], 'value-A')

  const selectionKeys = vendorSelectionKeys(scan, 'Apple')
  check('vendorSelectionKeys lists selectable Apple fields', selectionKeys.includes('Apple|X-ABUID'), true)
  check(
    'vendorSelectionKeys excludes the group-prefix entry',
    selectionKeys.every((key) => !key.endsWith(`|${GROUP_PREFIX_ENTRY}`)),
    true
  )

  const summary = summarizeVendorSelection(contacts, new Set(['Apple|X-ABUID', 'Android|X-ANDROID-CUSTOM']))
  check('summary counts the selected lines', summary.lines, 2)
  check('summary counts distinct contacts', summary.contacts, 2)
  const oneContact = summarizeVendorSelection(contacts, new Set(['Apple|X-ABUID', 'Apple|X-ABDATE']))
  check('summary does not double-count one contact', oneContact.contacts, 1)
  const emptySummary = summarizeVendorSelection(contacts, new Set())
  check('an empty selection summarizes zero lines', emptySummary.lines, 0)
  check('an empty selection summarizes zero contacts', emptySummary.contacts, 0)

  check('the fixture keeps item1.TEL as a normal phone', alice.tel.some((t) => t.value === '+1 202 555 0141'), true)
  check('the fixture keeps item1.EMAIL as a normal email', bob.email[0]?.value === 'bob@example.com', true)
  check('the fixture keeps URL as a normal URL field', alice.url[0]?.value === 'https://example.com/alice', true)
}

console.log('\n== vendor fields: removal and prefixes ==')
{
  const parsed = parseVCardFile(
    readFileSync(new NodeURL('../examples/vendors.vcf', import.meta.url), 'utf8')
  )
  const contacts = parsed.contacts
  const [alice, bob, carol, dan] = contacts

  const uidRemoved = removeVendorFields(contacts, new Set(['Apple|X-ABUID']))
  const aliceAfter = uidRemoved[0]
  check(
    'removal removes only the ticked field',
    aliceAfter.custom.some((x) => x.key === 'X-ABUID'),
    false
  )
  check(
    'removal keeps other fields of the same vendor',
    aliceAfter.custom.some((x) => x.key === 'X-ABDATE'),
    true
  )
  check('removal keeps the standard phone fields', aliceAfter.tel.length, 2)
  check('removal keeps the standard email field', aliceAfter.email[0]?.value, 'alice@example.com')
  check('removal leaves an unselected contact as the same object', uidRemoved[1], bob)
  check('removal does not mutate the original contact', alice.custom.some((x) => x.key === 'X-ABUID'), true)
  check('an empty selection returns the same contacts array', removeVendorFields(contacts, new Set()), contacts)

  const labelsRemoved = removeVendorFields(contacts, new Set(['Apple|X-ABLABEL']))[0]
  check(
    'removing X-ABLabel clears the modeled label',
    labelsRemoved.tel.find((t) => t.value === '+1 555 0101')?.label === undefined,
    true
  )
  check(
    'removing X-ABLabel removes the custom label line',
    labelsRemoved.custom.some((x) => x.key === 'X-ABLABEL'),
    false
  )
  check('removing X-ABLabel keeps the phone line', labelsRemoved.tel.length, 2)

  const prefixKept = removeUnusedGroupPrefixes([alice])[0]
  check(
    'a prefix used by two lines is kept',
    prefixKept.custom.find((x) => x.key === 'X-ABDATE')?.group,
    'item2'
  )
  check('a prefix used by one line is stripped', prefixKept.unknownLines.includes('BDAY:1980-04-12'), true)
  check('prefix removal never removes a line', prefixKept.unknownLines.length, alice.unknownLines.length)
  check(
    'untouched lines keep their text',
    prefixKept.unknownLines.includes('CATEGORIES:Family,Friends'),
    true
  )

  const labelThenPrefix = removeUnusedGroupPrefixes(
    removeVendorFields([alice], new Set(['Apple|X-ABLABEL']))
  )[0]
  check(
    'removing the label makes its group prefix unused',
    labelThenPrefix.custom.find((x) => x.key === 'X-ABDATE')?.group,
    ''
  )
  check(
    'prefix removal keeps the remaining grouped field',
    labelThenPrefix.custom.some((x) => x.key === 'X-ABDATE'),
    true
  )
  check(
    'prefix removal keeps every line on the card',
    labelThenPrefix.unknownLines.length,
    alice.unknownLines.length
  )

  const noPrefix = plainContact({ custom: [{ id: 'x-a', key: 'X-FOO', value: 'v' }] })
  check('a prefix-free contact is returned unchanged', removeUnusedGroupPrefixes([noPrefix])[0], noPrefix)

  const parseCase = parseVCardFile(
    vcard(
      'Case Person',
      'ITEM7.X-WA-ID;TYPE=HOME:wa-1\nitem8.X-ms-imaddress:sip:case@example.com\n'
    )
  ).contacts[0]
  const caseScan = scanVendorFields([parseCase])
  check('property names compare without case', caseScan.get('WhatsApp')?.has('X-WA-ID'), true)
  check(
    'a parameterized grouped X- line is recognized',
    caseScan.get('Microsoft')?.has('X-MS-IMADDRESS'),
    true
  )

  const customOnly = parseVCardFile(vcard('Double Count', 'X-KEEP:one\n')).contacts[0]
  const doubleScan = scanVendorFields([customOnly])
  check('an X- field is counted once', doubleScan.get(UNKNOWN_VENDOR)?.get('X-KEEP')?.lines, 1)
  check(
    'an X- field is not also kept as an unknown line',
    customOnly.unknownLines.filter((line) => line.startsWith('X-')).length,
    0
  )
  const duplicated = plainContact({
    custom: [{ id: 'x-dup', key: 'X-DUP', value: 'same' }],
    unknownLines: ['X-DUP:same'],
  })
  check(
    'the same X- field in both stores is not counted twice',
    scanVendorFields([duplicated]).get(UNKNOWN_VENDOR)?.get('X-DUP')?.lines,
    1
  )

  const proto = removeVendorFields([dan], new Set([`${UNKNOWN_VENDOR}|X-__PROTO__`]))[0]
  check(
    'X-__proto__ can be removed',
    proto.custom.some((x) => x.key.toUpperCase() === 'X-__PROTO__'),
    false
  )
  check(
    'removing X-__proto__ keeps the other unknown field',
    proto.custom.some((x) => x.key === 'X-SUPERAPP-ID'),
    true
  )
  check('vendor field handling does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  const protoGroup = plainContact({
    custom: [{ id: 'x-proto-group', key: 'X-PROTO', group: '__proto__', value: 'v' }],
  })
  check(
    'a __proto__ group does not break prefix removal',
    removeUnusedGroupPrefixes([protoGroup])[0].custom[0].group,
    '__proto__'
  )
  check('prefix handling does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  const odd = plainContact({
    custom: [{ id: 'x-odd', key: 'X-ODD<&>"', value: '<script>alert(1)</script>' }],
  })
  const oddScan = scanVendorFields([odd])
  check('an odd vendor property name is recognized', oddScan.get(UNKNOWN_VENDOR)?.has('X-ODD<&>"'), true)
  check(
    'an odd sample value stays plain text',
    oddScan.get(UNKNOWN_VENDOR)?.get('X-ODD<&>"')?.samples[0],
    '<script>alert(1)</script>'
  )

  check('scanVendorFields tolerates null', scanVendorFields(null).size, 0)
  check('scanVendorFields tolerates an empty list', scanVendorFields([]).size, 0)
  check('scanVendorFields ignores a null contact', scanVendorFields([null]).size, 0)
  check('removeVendorFields tolerates null', removeVendorFields(null, new Set()).length, 0)
  check('removeUnusedGroupPrefixes tolerates null', removeUnusedGroupPrefixes(null).length, 0)
  check('an empty contact scans to nothing', scanVendorFields([plainContact()]).size, 0)

  const hugeValue = 'x'.repeat(1024 * 1024)
  const hugeContact = plainContact({
    custom: [{ id: 'x-huge', key: 'X-HUGE', value: hugeValue }],
  })
  const hugeStart = Date.now()
  const hugeScan = scanVendorFields([hugeContact])
  check('a 1 MB vendor value is scanned', hugeScan.get(UNKNOWN_VENDOR)?.get('X-HUGE')?.lines, 1)
  check('a 1 MB vendor value is scanned quickly', Date.now() - hugeStart < 2000, true)
  check(
    'a 1 MB sample is truncated for display',
    hugeScan.get(UNKNOWN_VENDOR)?.get('X-HUGE')?.samples[0].length <= 121,
    true
  )

  const hugeLine = `item1.${'X'.repeat(1024 * 1024)}:v`
  const stripStart = Date.now()
  check('the prefix regex strips a 1 MB property line', stripPropertyGroup(hugeLine).startsWith('XXXX'), true)
  check('the prefix regex is fast on a 1 MB line', Date.now() - stripStart < 2000, true)
  check('a line without a prefix is unchanged', stripPropertyGroup('TEL:+1 555 0100'), 'TEL:+1 555 0100')
  check('a line without a colon is unchanged', stripPropertyGroup('not a vcard line'), 'not a vcard line')
  check(
    'parsePropertyLine exposes group, name and value',
    JSON.stringify(parsePropertyLine('item1.TEL;TYPE=CELL:+1 555 0100')),
    JSON.stringify({ group: 'item1', name: 'TEL', value: '+1 555 0100' })
  )

  const manyContacts = []
  for (let i = 0; i < 5000; i++) {
    manyContacts.push(
      plainContact({
        id: `c-${i}`,
        custom: [{ id: `x-${i}`, key: `X-VENDOR-${i % 5}`, value: `value-${i}` }],
      })
    )
  }
  const manyStart = Date.now()
  const bigScan = scanVendorFields(manyContacts)
  check('5000 contacts are scanned', bigScan.get(UNKNOWN_VENDOR)?.get('X-VENDOR-0')?.lines, 1000)
  check('5000 contacts scan in under 2 seconds', Date.now() - manyStart < 2000, true)

  const cleanupSelection = new Set([
    'Apple|X-ABUID',
    'Android|X-ANDROID-CUSTOM',
    'Microsoft|X-MS-IMADDRESS',
    `${UNKNOWN_VENDOR}|X-SUPERAPP-ID`,
  ])
  const cleaned = removeUnusedGroupPrefixes(removeVendorFields(contacts, cleanupSelection))
  const cleanedText = serializeVCardFile(cleaned)
  const reparsed = parseVCardFile(cleanedText).contacts
  check('the export drops a removed field', cleanedText.includes('X-ABUID'), false)
  check('the export keeps an unticked field', cleanedText.includes('X-PHONETIC-FIRST-NAME'), true)
  check('the export keeps the standard phone line', cleanedText.includes('TEL;TYPE=CELL:+1 202 555 0140'), true)
  check('the export keeps the standard email line', cleanedText.includes('EMAIL;TYPE=HOME:alice@example.com'), true)
  check('the round trip keeps the remaining Apple field', reparsed[0].custom.some((x) => x.key === 'X-ABDATE'), true)
  check(
    'the round trip keeps CATEGORIES',
    reparsed[0].unknownLines.some((line) => line.startsWith('CATEGORIES')),
    true
  )
  check('the round trip keeps every phone', reparsed[0].tel.length, 2)
}

console.log('\n== vendor fields: store removal ==')
{
  const vendorText = readFileSync(new NodeURL('../examples/vendors.vcf', import.meta.url), 'utf8')

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('vendors-store.vcf', vendorText)])
  const file = get(files).find((f) => f.name === 'vendors-store.vcf')
  const [alice, bob, carol, dan] = file.contacts
  const rawAlice = alice.raw
  history.clear()

  let notifications = 0
  const unsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const changed = removeVendorFieldsForContacts(
    file.id,
    [alice.id, bob.id],
    new Set(['Apple|X-ABUID']),
    false
  )
  unsubscribe()

  const after = get(files).find((f) => f.id === file.id)
  const afterAlice = after.contacts.find((c) => c.id === alice.id)
  const afterBob = after.contacts.find((c) => c.id === bob.id)
  const afterCarol = after.contacts.find((c) => c.id === carol.id)

  check('removeVendorFieldsForContacts reports changed contacts', changed, 1)
  check('removeVendorFieldsForContacts performs one files update', notifications, 1)
  check(
    'removeVendorFieldsForContacts removes the ticked field',
    afterAlice.custom.some((x) => x.key === 'X-ABUID'),
    false
  )
  check('removeVendorFieldsForContacts marks the contact edited', afterAlice.edited, true)
  check('removeVendorFieldsForContacts keeps the original raw snapshot', afterAlice.raw, rawAlice)
  check('removeVendorFieldsForContacts leaves an unchanged scoped contact alone', afterBob, bob)
  check('removeVendorFieldsForContacts leaves an out-of-scope contact alone', afterCarol, carol)
  check('removeVendorFieldsForContacts makes the file dirty', isDirty(after), true)
  check('removeVendorFieldsForContacts creates one undo step', history.canUndo(), true)
  undo()
  check(
    'undo restores the removed vendor field',
    get(files)
      .find((f) => f.id === file.id)
      .contacts.find((c) => c.id === alice.id)
      .custom.some((x) => x.key === 'X-ABUID'),
    true
  )
  redo()
  check(
    'redo removes the vendor field again',
    get(files)
      .find((f) => f.id === file.id)
      .contacts.find((c) => c.id === alice.id)
      .custom.some((x) => x.key === 'X-ABUID'),
    false
  )

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('vendors-prefix.vcf', vendorText)])
  const prefixFile = get(files).find((f) => f.name === 'vendors-prefix.vcf')
  const prefixAlice = prefixFile.contacts[0]
  const beforeLines = prefixAlice.unknownLines.length
  const prefixChanged = removeVendorFieldsForContacts(
    prefixFile.id,
    [prefixAlice.id],
    new Set(['Apple|X-ABLABEL']),
    true
  )
  const prefixAfter = get(files)
    .find((f) => f.id === prefixFile.id)
    .contacts.find((c) => c.id === prefixAlice.id)
  check('prefix removal in the store reports the changed contact', prefixChanged, 1)
  check(
    'prefix removal clears the modeled label',
    prefixAfter.tel.find((t) => t.value === '+1 555 0101')?.label === undefined,
    true
  )
  check(
    'prefix removal strips the now-unused group',
    prefixAfter.custom.find((x) => x.key === 'X-ABDATE')?.group,
    ''
  )
  check('prefix removal never removes a line in the store', prefixAfter.unknownLines.length, beforeLines)
  check('prefix removal keeps the phone', prefixAfter.tel.length, 2)

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('vendors-all.vcf', vendorText)])
  const allFile = get(files).find((f) => f.name === 'vendors-all.vcf')
  check(
    'a null contact scope applies to all contacts',
    removeVendorFieldsForContacts(
      allFile.id,
      null,
      new Set(['Apple|X-ABUID', 'Android|X-ANDROID-CUSTOM']),
      false
    ),
    2
  )
  check(
    'an empty selected scope is a no-op',
    removeVendorFieldsForContacts(allFile.id, [], new Set(['Microsoft|X-MS-IMADDRESS']), false),
    0
  )
  check(
    'an empty selection without prefix removal is a no-op',
    removeVendorFieldsForContacts(allFile.id, null, new Set(), false),
    0
  )
  check(
    'a null selection without prefix removal is a no-op',
    removeVendorFieldsForContacts(allFile.id, null, null, false),
    0
  )
  check(
    'an unknown file is a no-op',
    removeVendorFieldsForContacts('missing-vendor-file', null, new Set(['Apple|X-ABUID']), false),
    0
  )
  const prefixOnly = removeVendorFieldsForContacts(allFile.id, [allFile.contacts[0].id], new Set(), true)
  check('prefix-only removal reports the changed contact', prefixOnly, 1)
}

console.log('\n== vendor conversion: rules, labels, dates and modes ==')
{
  const allRules = ['labels', 'birthday-year', 'anniversary']

  // ---- rule metadata and pure helpers ----
  check('three conversion rules are exported', VENDOR_CONVERSION_RULES.length, 3)
  check(
    'the rule ids are stable',
    VENDOR_CONVERSION_RULES.map((rule) => rule.id).join(','),
    'labels,birthday-year,anniversary'
  )
  check(
    'every rule has a title and a description',
    VENDOR_CONVERSION_RULES.every(
      (rule) => typeof rule.title === 'string' && rule.title.length > 0 && typeof rule.description === 'string' && rule.description.length > 0
    ),
    true
  )
  check(
    'only the anniversary rule needs vCard 4.0',
    VENDOR_CONVERSION_RULES.filter((rule) => rule.needs40).map((rule) => rule.id).join(','),
    'anniversary'
  )
  check('the default rule selection is all rules', defaultVendorConversionRuleIds().join(','), allRules.join(','))
  check('the apply label uses singular forms', formatVendorConvertApplyLabel(1, 1), 'Apply (1 change in 1 contact)')
  check('the apply label uses plural forms', formatVendorConvertApplyLabel(8, 2), 'Apply (8 changes in 2 contacts)')
  check('the apply label tolerates bad input', formatVendorConvertApplyLabel(null, undefined), 'Apply (0 changes in 0 contacts)')
  check('the all scope resolves to every file contact', resolveVendorConvertScope('all', [1, 2], [1]).length, 2)
  check('the selected scope resolves to the selection', resolveVendorConvertScope('selected', [1, 2], [1]).length, 1)
  check('the scope helper tolerates null', resolveVendorConvertScope('all', null, null).length, 0)

  // ---- label mapping ----
  const labelContact = plainContact({
    id: 'c-labels',
    fn: 'Label Person',
    tel: [
      { id: 't1', value: '+1', type: '', label: '_$!<Mobile>!$_' },
      { id: 't2', value: '+2', type: '', label: '_$!<Home>!$_' },
      { id: 't3', value: '+3', type: '', label: '_$!<Work>!$_' },
      { id: 't4', value: '+4', type: '', label: '_$!<Other>!$_' },
      { id: 't5', value: '+5', type: '', label: '_$!<HomePage>!$_' },
      { id: 't6', value: '+6', type: '', label: 'Mother' },
      { id: 't7', value: '+7', type: '', label: 'My "Best"; Friend: Mom,' },
      { id: 't8', value: '+8', type: '', label: ';"' },
      { id: 't9', value: '+9', type: '', label: '_$!<母亲>!$_' },
      { id: 't10', value: '+10', type: 'CELL', label: '_$!<Mobile>!$_' },
      { id: 't11', value: '+11', type: 'home', label: 'Mother' },
      { id: 't12', value: '+12', type: '', label: ' A\tB ' },
      { id: 't13', value: '+13', type: '', label: 'a'.repeat(1024 * 1024) },
    ],
    email: [{ id: 'e1', value: 'a@example.com', type: '', label: '_$!<Work>!$_' }],
    url: [{ id: 'u1', value: 'https://example.com', type: '', label: '_$!<HomePage>!$_' }],
    adr: [
      {
        id: 'a1',
        type: '',
        poBox: '',
        ext: '',
        street: '1 St',
        city: 'C',
        region: 'R',
        postalCode: 'P',
        country: 'US',
        display: '1 St, C',
        label: '_$!<Home>!$_',
      },
    ],
  })
  const labelStart = Date.now()
  const labelResult = convertVendorFields([labelContact], ['labels'], {})
  const labelAfter = labelResult.contacts[0]
  const telById = (id) => labelAfter.tel.find((item) => item.id === id)
  const inputTelById = (id) => labelContact.tel.find((item) => item.id === id)
  const typeOf = (contact, list, id) => contact[list].find((item) => item.id === id)?.type

  check('Mobile becomes CELL', telById('t1')?.type, 'CELL')
  check('Home becomes HOME', telById('t2')?.type, 'HOME')
  check('Work becomes WORK', telById('t3')?.type, 'WORK')
  check('Other produces no label', telById('t4')?.type, '')
  check('HomePage produces no label', telById('t5')?.type, '')
  check('a custom label becomes X-Mother', telById('t6')?.type, 'X-Mother')
  check(
    'a label with quotes and separators is cleaned',
    telById('t7')?.type,
    'X-My-Best-Friend-Mom'
  )
  check('a label that cleans to nothing is skipped', telById('t8')?.type, '')
  check('a CJK label is kept', telById('t9')?.type, 'X-母亲')
  check('an existing same TYPE is not added twice', telById('t10')?.type, 'CELL')
  check('an existing different TYPE is kept and extended', telById('t11')?.type, 'home, X-Mother')
  check('whitespace is removed and the rest becomes one token', telById('t12')?.type, 'X-AB')
  check(
    'a 1 MB label is capped at 40 code points',
    telById('t13')?.type,
    `X-${'a'.repeat(40)}`
  )
  check('a 1 MB label converts quickly', Date.now() - labelStart < 2000, true)
  check('the email label is converted', typeOf(labelAfter, 'email', 'e1'), 'WORK')
  check('a HomePage URL label produces no TYPE', typeOf(labelAfter, 'url', 'u1'), '')
  check('an address label is converted', typeOf(labelAfter, 'adr', 'a1'), 'HOME')
  check('the label count is exact', labelResult.counts.labels, 11)
  check('the label conversion reports one contact', labelResult.changedContacts.length, 1)
  check('the input contact is not mutated', inputTelById('t1')?.type, '')
  check('the input label is not mutated', inputTelById('t1')?.label, '_$!<Mobile>!$_')
  check('keep mode keeps the original label', telById('t1')?.label, '_$!<Mobile>!$_')

  const labelScan = scanConversions([labelContact], ['labels'])
  check(
    'the skipped labels are grouped by reason',
    labelScan.skipped.map((group) => group.reason).sort().join(','),
    ['TYPE already set', 'built-in label has no standard equivalent', 'label is empty after cleanup'].sort().join(',')
  )
  check('Other, HomePage and the HomePage URL are all reported', labelScan.skipped.find((g) => g.reason === 'built-in label has no standard equivalent')?.count, 3)
  check('the duplicate TYPE is reported', labelScan.skipped.find((g) => g.reason === 'TYPE already set')?.count, 1)
  check('the empty label is reported', labelScan.skipped.find((g) => g.reason === 'label is empty after cleanup')?.count, 1)

  const labelRemoved = convertVendorFields([labelContact], ['labels'], { removeOriginals: true }).contacts[0]
  check(
    'remove mode drops the converted label',
    labelRemoved.tel.find((item) => item.id === 't1')?.label === undefined,
    true
  )
  check(
    'remove mode keeps a skipped label',
    labelRemoved.tel.find((item) => item.id === 't4')?.label,
    '_$!<Other>!$_'
  )
  check(
    'remove mode keeps an empty-after-cleanup label',
    labelRemoved.tel.find((item) => item.id === 't8')?.label,
    ';"'
  )
  check(
    'remove mode keeps a duplicate TYPE label',
    labelRemoved.tel.find((item) => item.id === 't10')?.label,
    '_$!<Mobile>!$_'
  )

  const secondLabelRun = convertVendorFields(labelAfter ? [labelAfter] : [], ['labels'], {})
  check('a second label run changes nothing', secondLabelRun.total, 0)
  check('a second label run keeps the same contact object', secondLabelRun.contacts[0], labelAfter)

  // ---- birthday-year ----
  const birthdayContact = plainContact({
    id: 'c-bday',
    unknownLines: [
      'BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-15',
      'BDAY;X-APPLE-OMIT-YEAR=1604:1990-01-01',
      'BDAY:1604-03-15',
      'BDAY;X-APPLE-OMIT-YEAR=1604:1604-13-40',
      'BDAY;X-APPLE-OMIT-YEAR=1604:16040315',
      'BDAY;X-APPLE-OMIT-YEAR=1604:--03-15',
    ],
  })
  const bdayKeep = convertVendorFields([birthdayContact], ['birthday-year'], {})
  check(
    'a 1604 birthday is rewritten without a year and keeps the parameter',
    bdayKeep.contacts[0].unknownLines[0],
    'BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'
  )
  check(
    'another year with the parameter is untouched',
    bdayKeep.contacts[0].unknownLines[1],
    'BDAY;X-APPLE-OMIT-YEAR=1604:1990-01-01'
  )
  check('a birthday without the parameter is untouched', bdayKeep.contacts[0].unknownLines[2], 'BDAY:1604-03-15')
  check(
    'an impossible 1604 date is skipped and kept',
    bdayKeep.contacts[0].unknownLines[3],
    'BDAY;X-APPLE-OMIT-YEAR=1604:1604-13-40'
  )
  check(
    'a compact 1604 date is accepted',
    bdayKeep.contacts[0].unknownLines[4],
    'BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'
  )
  check(
    'an already converted birthday is untouched',
    bdayKeep.contacts[0].unknownLines[5],
    'BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'
  )
  check('the birthday count covers the two accepted forms', bdayKeep.counts['birthday-year'], 2)

  const bdayScan = scanConversions([birthdayContact], ['birthday-year'])
  check(
    'the impossible birthday is reported as no accepted form',
    bdayScan.skipped.find((group) => group.reason === 'no accepted form')?.count,
    1
  )

  const bdayRemove = convertVendorFields([birthdayContact], ['birthday-year'], { removeOriginals: true })
  check(
    'remove mode drops the omit-year parameter',
    bdayRemove.contacts[0].unknownLines[0],
    'BDAY:--03-15'
  )
  check(
    'remove mode keeps an untouched other-year parameter',
    bdayRemove.contacts[0].unknownLines[1],
    'BDAY;X-APPLE-OMIT-YEAR=1604:1990-01-01'
  )
  check(
    'remove mode keeps a skipped birthday line',
    bdayRemove.contacts[0].unknownLines[3],
    'BDAY;X-APPLE-OMIT-YEAR=1604:1604-13-40'
  )
  const secondBdayRun = convertVendorFields(bdayKeep.contacts, ['birthday-year'], {})
  check('a second birthday run changes nothing', secondBdayRun.total, 0)

  // ---- anniversary ----
  const anniversaryContact = plainContact({
    id: 'c-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: 'item1', value: '_$!<Anniversary>!$_' },
      { id: 'd2', key: 'X-ABDATE', group: 'item2', value: '2020-07-02' },
      { id: 'l2', key: 'X-ABLabel', group: 'item2', value: 'First met' },
    ],
  })
  const annKeep = convertVendorFields([anniversaryContact], ['anniversary'], {})
  check(
    'an Anniversary X-ABDATE becomes ANNIVERSARY',
    annKeep.contacts[0].unknownLines.includes('ANNIVERSARY:2019-06-01'),
    true
  )
  check('the custom label with another name is not converted', annKeep.counts.anniversary, 1)
  check(
    'keep mode keeps the converted X-ABDATE',
    annKeep.contacts[0].custom.some((item) => item.id === 'd1'),
    true
  )
  check(
    'keep mode keeps the converted X-ABLabel',
    annKeep.contacts[0].custom.some((item) => item.id === 'l1'),
    true
  )

  const annRemove = convertVendorFields([anniversaryContact], ['anniversary'], { removeOriginals: true })
  check(
    'remove mode removes the converted X-ABDATE',
    annRemove.contacts[0].custom.some((item) => item.id === 'd1'),
    false
  )
  check(
    'remove mode removes the converted X-ABLabel',
    annRemove.contacts[0].custom.some((item) => item.id === 'l1'),
    false
  )
  check(
    'remove mode keeps another X-ABDATE label',
    annRemove.contacts[0].custom.some((item) => item.id === 'd2'),
    true
  )
  check(
    'remove mode keeps the ANNIVERSARY field',
    annRemove.contacts[0].unknownLines.includes('ANNIVERSARY:2019-06-01'),
    true
  )
  const secondAnnRun = convertVendorFields(annKeep.contacts, ['anniversary'], {})
  check('a second anniversary run changes nothing', secondAnnRun.total, 0)
  const secondAnnScan = scanConversions(annKeep.contacts, ['anniversary'])
  check('a converted anniversary is not reported as skipped', secondAnnScan.skipped.length, 0)

  const sameAnniversary = plainContact({
    id: 'c-same-ann',
    sourceVersion: '4.0',
    unknownLines: ['ANNIVERSARY:2019-06-01'],
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: 'item1', value: '_$!<Anniversary>!$_' },
    ],
  })
  const sameAnnResult = convertVendorFields([sameAnniversary], ['anniversary'], {})
  check('an equal existing ANNIVERSARY is never overwritten', sameAnnResult.total, 0)
  check(
    'an equal existing ANNIVERSARY is skipped silently',
    scanConversions([sameAnniversary], ['anniversary']).skipped.length,
    0
  )

  const differentAnniversary = plainContact({
    id: 'c-diff-ann',
    sourceVersion: '4.0',
    unknownLines: ['ANNIVERSARY:2001-02-03'],
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '2005-05-06' },
      { id: 'l1', key: 'X-ABLabel', group: 'item1', value: '_$!<Anniversary>!$_' },
    ],
  })
  const differentAnnResult = convertVendorFields([differentAnniversary], ['anniversary'], {})
  check('a different existing ANNIVERSARY is never overwritten', differentAnnResult.total, 0)
  check(
    'a different existing ANNIVERSARY is reported as target already set',
    scanConversions([differentAnniversary], ['anniversary']).skipped.find(
      (group) => group.reason === 'target already set'
    )?.count,
    1
  )

  const emptyAnniversary = plainContact({
    id: 'c-empty-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '  ' },
      { id: 'l1', key: 'X-ABLabel', group: 'item1', value: '_$!<Anniversary>!$_' },
    ],
  })
  const emptyAnnResult = convertVendorFields([emptyAnniversary], ['anniversary'], {})
  check('an empty anniversary date is not converted', emptyAnnResult.total, 0)
  check(
    'an empty anniversary date is reported as no accepted form',
    scanConversions([emptyAnniversary], ['anniversary']).skipped.find(
      (group) => group.reason === 'no accepted form'
    )?.count,
    1
  )

  const twoAnniversaries = plainContact({
    id: 'c-two-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: 'item1', value: '_$!<Anniversary>!$_' },
      { id: 'd2', key: 'X-ABDATE', group: 'item2', value: '2020-07-02' },
      { id: 'l2', key: 'X-ABLabel', group: 'item2', value: '_$!<Anniversary>!$_' },
    ],
  })
  const twoAnnResult = convertVendorFields([twoAnniversaries], ['anniversary'], {})
  check('two Anniversary X-ABDATE values are not converted', twoAnnResult.counts.anniversary, 0)
  check(
    'two Anniversary dates are reported as ambiguous',
    scanConversions([twoAnniversaries], ['anniversary']).skipped.find(
      (group) => group.reason === 'more than one anniversary date'
    )?.count,
    2
  )

  const ungroupedAnniversary = plainContact({
    id: 'c-ungrouped-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: '', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: '', value: '_$!<Anniversary>!$_' },
    ],
  })
  check(
    'an ungrouped X-ABDATE is not converted',
    convertVendorFields([ungroupedAnniversary], ['anniversary'], {}).total,
    0
  )

  const wrongGroupAnniversary = plainContact({
    id: 'c-wrong-group-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: 'item1', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: 'item2', value: '_$!<Anniversary>!$_' },
    ],
  })
  check(
    'a label in another group does not convert an X-ABDATE',
    convertVendorFields([wrongGroupAnniversary], ['anniversary'], {}).total,
    0
  )

  check('formatAnniversaryLine escapes its value', formatAnniversaryLine('a;b'), 'ANNIVERSARY:a\\;b')

  // ---- no standard equivalent ----
  const fixtureText = readFileSync(new NodeURL('../examples/apple-export.vcf', import.meta.url), 'utf8')
  const fixture = parseVCardFile(fixtureText)
  const fixtureScan = scanConversions(fixture.contacts, allRules)
  const noEquivalent = new Map(fixtureScan.noEquivalent.map((entry) => [entry.property, entry]))
  check('the fixture parses four cards', fixture.contacts.length, 4)
  check('the fixture parses without warnings', fixture.warnings.length, 0)
  check('the fixture keeps Alice Apple as the first name', fixture.contacts[0].fn, 'Alice Apple')
  check('X-ABUID is listed as having no equivalent', noEquivalent.has('X-ABUID'), true)
  check('X-APPLE-* is listed as having no equivalent', noEquivalent.has('X-APPLE-ABUID'), true)
  check('X-SOCIALPROFILE is listed as having no equivalent', noEquivalent.has('X-SOCIALPROFILE'), true)
  check('X-ABRELATEDNAMES is listed as having no equivalent', noEquivalent.has('X-ABRELATEDNAMES'), true)
  check('X-PHONETIC-* is listed as having no equivalent', noEquivalent.has('X-PHONETIC-FIRST-NAME'), true)
  check('X-ABADR is listed as having no equivalent', noEquivalent.has('X-ABADR'), true)
  check('X-ABLABEL is not listed as having no equivalent', noEquivalent.has('X-ABLABEL'), false)
  check('X-ABDATE is not listed as having no equivalent', noEquivalent.has('X-ABDATE'), false)
  check(
    'the group-prefix entry is not listed as having no equivalent',
    noEquivalent.has(GROUP_PREFIX_ENTRY),
    false
  )
  check('X-ABUID has one line and one contact', `${noEquivalent.get('X-ABUID')?.lines}/${noEquivalent.get('X-ABUID')?.contacts}`, '1/1')
  check(
    'the fixture counts are exact',
    `${fixtureScan.counts.labels}/${fixtureScan.counts['birthday-year']}/${fixtureScan.counts.anniversary}`,
    '6/1/0'
  )
  check('the fixture total is seven changes', fixtureScan.total, 7)
  check('the fixture changes two contacts', fixtureScan.contacts, 2)
  check('the preview is capped at 100 rows', fixtureScan.preview.length, 7)
  check(
    'the fixture skipped reasons are grouped',
    fixtureScan.skipped.map((group) => group.reason).sort().join(','),
    [
      'another BDAY is already set',
      'built-in label has no standard equivalent',
      'label is empty after cleanup',
      'needs vCard 4.0',
    ].sort().join(',')
  )

  // ---- keep and remove modes on the fixture ----
  const fixtureKeep = convertVendorFields(fixture.contacts, allRules, {})
  const fixtureRemove = convertVendorFields(fixture.contacts, allRules, { removeOriginals: true })
  const keepText = serializeVCardFile(fixtureKeep.contacts)
  const removeText = serializeVCardFile(fixtureRemove.contacts)
  const countOccurrences = (text, needle) => text.split(needle).length - 1

  check('keep mode keeps every X-ABLabel line', countOccurrences(keepText, 'X-ABLabel'), 12)
  check('keep mode keeps every X-ABDATE line', countOccurrences(keepText, 'X-ABDATE'), 4)
  check('keep mode keeps the omit-year parameter', keepText.includes('BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'), true)
  check('remove mode keeps skipped X-ABLabel lines', countOccurrences(removeText, 'X-ABLabel'), 6)
  check('remove mode keeps skipped X-ABDATE lines', countOccurrences(removeText, 'X-ABDATE'), 4)
  check('remove mode removes the converted omit-year parameter', removeText.includes('BDAY:--03-15'), true)
  check(
    'remove mode drops the conflicting omit-year parameter',
    countOccurrences(removeText, 'X-APPLE-OMIT-YEAR'),
    0
  )
  check('remove mode does not write the anniversary into a 3.0 card', removeText.includes('ANNIVERSARY:2019-06-01'), false)
  check(
    'remove mode never removes a skipped HomePage label',
    removeText.includes('_$!<HomePage>!$_'),
    true
  )
  const removeReparsed = parseVCardFile(removeText).contacts
  check(
    'remove mode never removes the empty label',
    removeReparsed[0].tel.find((item) => item.value === '+1 202 555 0142')?.label,
    ',"'
  )
  check(
    'remove mode never removes a different existing anniversary date',
    removeText.includes('X-ABDATE:2005-05-06'),
    true
  )

  // ---- input immutability and references ----
  check('the input contacts array is not replaced', Array.isArray(fixture.contacts), true)
  check('the input Alice phone is not mutated', fixture.contacts[0].tel[0].type, '')
  check('the input Alice keeps its label', fixture.contacts[0].tel[0].label, '_$!<Mobile>!$_')
  check('changed Bob gets a new object', fixtureKeep.contacts[1] === fixture.contacts[1], false)
  check('unchanged Carol keeps her object', fixtureKeep.contacts[2], fixture.contacts[2])
  check('changed Alice gets a new object', fixtureKeep.contacts[0] === fixture.contacts[0], false)
  check('changed Proto gets a new object', fixtureKeep.contacts[3] === fixture.contacts[3], false)
  check(
    'the changed contact ids are reported',
    fixtureKeep.changedContacts.join(','),
    `${fixture.contacts[0].id},${fixture.contacts[1].id},${fixture.contacts[3].id}`
  )

  // ---- __proto__ group ----
  const protoContact = fixture.contacts[3]
  check('the __proto__ group TEL is modeled', protoContact.tel.length, 1)
  check('the __proto__ group label is attached', protoContact.tel[0].label, '_$!<Mobile>!$_')
  check(
    'the __proto__ group is converted',
    fixtureKeep.contacts[3].tel[0].type,
    'CELL'
  )
  check(
    'the __proto__ group exports a standard TYPE',
    keepText.includes('TYPE=CELL:+1 202 555 0145'),
    true
  )
  check('the __proto__ group does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  const protoAnniversary = plainContact({
    id: 'c-proto-ann',
    sourceVersion: '4.0',
    custom: [
      { id: 'd1', key: 'X-ABDATE', group: '__proto__', value: '2019-06-01' },
      { id: 'l1', key: 'X-ABLabel', group: '__proto__', value: '_$!<Anniversary>!$_' },
    ],
  })
  check(
    'a __proto__ anniversary group is converted',
    convertVendorFields([protoAnniversary], ['anniversary'], {}).total,
    1
  )
  check('anniversary handling does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  // ---- idempotence ----
  const secondFixtureRun = convertVendorFields(fixtureKeep.contacts, allRules, {})
  check('a second fixture run changes nothing', secondFixtureRun.total, 0)
  check('a second fixture run changes no contact', secondFixtureRun.changedContacts.length, 0)
  check(
    'a second fixture run keeps every contact object',
    secondFixtureRun.contacts.every((contact, index) => contact === fixtureKeep.contacts[index]),
    true
  )

  // ---- preview cap and 5000 contacts ----
  const manyLabelContacts = []
  for (let i = 0; i < 5000; i++) {
    manyLabelContacts.push(
      plainContact({
        id: `c-many-${i}`,
        fn: `Many ${i}`,
        tel: [{ id: `t-${i}`, value: `+1 555 ${i}`, type: '', label: 'Mother' }],
      })
    )
  }
  const manyStart = Date.now()
  const manyResult = convertVendorFields(manyLabelContacts, ['labels'], {})
  check('5000 contacts are converted', manyResult.counts.labels, 5000)
  check('5000 contacts convert in under 2 seconds', Date.now() - manyStart < 2000, true)
  const manyScan = scanConversions(manyLabelContacts, ['labels'])
  check('the preview stops at 100 rows', manyScan.preview.length, 100)
  check('the preview total still counts every change', manyScan.total, 5000)
  check('the preview contact total is every contact', manyScan.contacts, 5000)

  // ---- bad input ----
  check('scanConversions tolerates null', scanConversions(null, allRules).total, 0)
  check('scanConversions tolerates an empty list', scanConversions([], allRules).total, 0)
  check('scanConversions tolerates a null contact', scanConversions([null], allRules).total, 0)
  check('scanConversions tolerates null rules', scanConversions([labelContact], null).total, 0)
  check(
    'scanConversions still counts every rule when none are selected',
    scanConversions([labelContact], []).counts.labels,
    11
  )
  check('convertVendorFields tolerates null', convertVendorFields(null, allRules).contacts.length, 0)
  check('convertVendorFields tolerates an empty list', convertVendorFields([], allRules).total, 0)
  check('convertVendorFields tolerates a null contact', convertVendorFields([null], allRules).contacts.length, 1)
  check('convertVendorFields tolerates null rules', convertVendorFields([labelContact], null).total, 0)
  check(
    'an unknown rule id is ignored',
    convertVendorFields([labelContact], ['__proto__'], {}).total,
    0
  )
  check(
    'a Set of rule ids is accepted',
    convertVendorFields([labelContact], new Set(['labels']), {}).counts.labels,
    11
  )
  check(
    'odd label text stays plain text',
    convertVendorFields(
      [plainContact({ id: 'c-odd', tel: [{ id: 't', value: '+1', type: '', label: '<script>alert(1)</script>' }] })],
      ['labels'],
      {}
    ).contacts[0].tel[0].type,
    'X-<script>alert(1)</script>'
  )
  check('a __proto__ rule id does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  // ---- 3.0 and 4.0 round trips ----
  const roundTrip3 = parseVCardFile(keepText).contacts
  const roundTrip4 = parseVCardFile(serializeVCardFile(fixtureKeep.contacts, '4.0')).contacts
  const alice3 = roundTrip3[0]
  const alice4 = roundTrip4[0]
  const aliceTypes = (contact) =>
    contact.tel
      .map((item) => String(item.type ?? '').toLowerCase())
      .filter(Boolean)
      .sort()
  check(
    '3.0 round trip keeps the converted phone types',
    aliceTypes(alice3).join(','),
    ['cell', 'x-mother', 'x-母亲', 'x-my-best-friend-mom'].sort().join(',')
  )
  check(
    '4.0 round trip keeps the converted phone types',
    aliceTypes(alice4).join(','),
    ['cell', 'x-mother', 'x-母亲', 'x-my-best-friend-mom'].sort().join(',')
  )
  check('3.0 round trip has no anniversary', alice3.unknownLines.includes('ANNIVERSARY:2019-06-01'), false)
  check('4.0 export of a 3.0 contact has no anniversary', alice4.unknownLines.includes('ANNIVERSARY:2019-06-01'), false)
  check('3.0 round trip keeps the birthday without a year', alice3.unknownLines.includes('BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'), true)
  check('4.0 round trip keeps the birthday without a year', alice4.unknownLines.includes('BDAY;X-APPLE-OMIT-YEAR=1604:--03-15'), true)
  check('3.0 round trip keeps the email TYPE', alice3.email[0]?.type, 'work')
  check('4.0 round trip keeps the email TYPE', alice4.email[0]?.type, 'work')
  check('3.0 round trip keeps the HomePage label', alice3.url[0]?.label, '_$!<HomePage>!$_')
  check('4.0 round trip keeps the HomePage label', alice4.url[0]?.label, '_$!<HomePage>!$_')
  // The fixture is export-clean in both versions: re-parsing the writer output
  // must match the contacts it came from.
  check(
    'the 3.0 export check finds no differences',
    checkExportedContacts(fixtureKeep.contacts, keepText, '3.0').ok,
    true
  )
  check(
    'the 4.0 export check finds no differences',
    checkExportedContacts(fixtureKeep.contacts, serializeVCardFile(fixtureKeep.contacts, '4.0'), '4.0').ok,
    true
  )

  // ---- writer: labels cannot cross-wire ----
  const crossWire = convertVendorFields(
    [
      plainContact({
        id: 'c-wire',
        fn: 'Wire Person',
        tel: [
          { id: 't1', value: '+1', type: '', label: '_$!<Mobile>!$_' },
          { id: 't2', value: '+2', type: '', label: 'Mother' },
        ],
      }),
    ],
    ['labels'],
    {}
  ).contacts[0]
  const wireText = serializeVCardFile([crossWire])
  const wireLines = wireText.split('\r\n')
  const wireTelIndex = wireLines.findIndex((line) => line.includes('TEL;TYPE=CELL'))
  check('a converted field is written with its TYPE', wireTelIndex >= 0, true)
  check(
    'its X-ABLabel is written in the same group',
    wireLines[wireTelIndex + 1]?.startsWith(`${wireLines[wireTelIndex].split('.')[0]}.X-ABLabel:`),
    true
  )
  check('the custom TYPE keeps its case', wireText.includes('TYPE=X-Mother'), true)
  const wireRemoveText = serializeVCardFile(
    convertVendorFields(
      [
        plainContact({
          id: 'c-wire-remove',
          fn: 'Wire Remove',
          tel: [
            { id: 't1', value: '+1', type: '', label: '_$!<Mobile>!$_' },
            { id: 't2', value: '+2', type: '', label: 'Mother' },
          ],
        }),
      ],
      ['labels'],
      { removeOriginals: true }
    ).contacts
  )
  check('remove mode writes no X-ABLabel for a converted field', wireRemoveText.includes('X-ABLabel'), false)
  check('remove mode writes no group prefix for a converted field', /^item\d+\./m.test(wireRemoveText), false)
}

console.log('\n== vendor conversion: store adapter ==')
{
  const fixtureText = readFileSync(new NodeURL('../examples/apple-export.vcf', import.meta.url), 'utf8')
  const allRules = ['labels', 'birthday-year', 'anniversary']

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('apple-export-store.vcf', fixtureText)])
  const file = get(files).find((f) => f.name === 'apple-export-store.vcf')
  const beforeContacts = file.contacts
  const [alice, bob, carol, proto] = beforeContacts
  const rawAlice = alice.raw
  history.clear()

  let notifications = 0
  const unsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const counts = convertVendorFieldsForContacts(file.id, null, allRules, false)
  unsubscribe()

  const after = get(files).find((f) => f.id === file.id)
  const afterAlice = after.contacts.find((contact) => contact.id === alice.id)
  const afterBob = after.contacts.find((contact) => contact.id === bob.id)
  const afterCarol = after.contacts.find((contact) => contact.id === carol.id)
  const afterProto = after.contacts.find((contact) => contact.id === proto.id)

  check('the store adapter reports the label count', counts.labels, 6)
  check('the store adapter reports the birthday count', counts['birthday-year'], 1)
  check('the store adapter reports the anniversary count', counts.anniversary, 0)
  check('the store adapter reports the total', counts.total, 7)
  check('the store adapter reports the changed contacts', counts.contacts, 3)
  check('the store adapter performs one files update', notifications, 1)
  check('the store adapter marks Alice edited', afterAlice.edited, true)
  check('the store adapter marks Bob edited', afterBob.edited, true)
  check('the store adapter marks Proto edited', afterProto.edited, true)
  check('the store adapter keeps the original raw snapshot', afterAlice.raw, rawAlice)
  check('the store adapter leaves Carol alone', afterCarol, carol)
  check('the store adapter makes the file dirty', isDirty(after), true)
  check('the store adapter creates one undo step', history.canUndo(), true)

  undo()
  const undone = get(files).find((f) => f.id === file.id)
  check('undo restores the converted phone type', undone.contacts.find((c) => c.id === alice.id).tel[0].type, '')
  check('undo restores the converted anniversary', undone.contacts.find((c) => c.id === alice.id).unknownLines.includes('ANNIVERSARY:2019-06-01'), false)
  redo()
  const redone = get(files).find((f) => f.id === file.id)
  check('redo restores the converted phone type', redone.contacts.find((c) => c.id === alice.id).tel[0].type, 'CELL')

  const undoStepsBefore = history.canUndo()
  const secondCounts = convertVendorFieldsForContacts(file.id, null, allRules, false)
  check('a second store run changes nothing', secondCounts.total, 0)
  check('a second store run reports no contacts', secondCounts.contacts, 0)
  check('a second store run does not create another update', history.canUndo(), undoStepsBefore)

  check(
    'an empty selected scope is a no-op',
    convertVendorFieldsForContacts(file.id, [], allRules, false).total,
    0
  )
  check(
    'an empty rule list is a no-op',
    convertVendorFieldsForContacts(file.id, null, [], false).total,
    0
  )
  check(
    'a null rule list is a no-op',
    convertVendorFieldsForContacts(file.id, null, null, false).total,
    0
  )
  check(
    'an unknown file is a no-op',
    convertVendorFieldsForContacts('missing-convert-file', null, allRules, false).total,
    0
  )

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('apple-export-remove-store.vcf', fixtureText)])
  const removeFile = get(files).find((f) => f.name === 'apple-export-remove-store.vcf')
  history.clear()
  const removeCounts = convertVendorFieldsForContacts(removeFile.id, null, allRules, true)
  const removeAfter = get(files).find((f) => f.id === removeFile.id)
  const removeAlice = removeAfter.contacts[0]
  check('the remove-mode store adapter reports the total', removeCounts.total, 7)
  check(
    'the remove-mode store adapter drops the converted label',
    removeAlice.tel.find((item) => item.value === '+1 555 0100')?.label === undefined,
    true
  )
  check(
    'the remove-mode store adapter keeps the skipped label',
    removeAlice.url[0]?.label,
    '_$!<HomePage>!$_'
  )
  check(
    'the remove-mode store adapter keeps the 3.0 X-ABDATE',
    removeAlice.custom.some((item) => item.key === 'X-ABDATE' && item.value === '2019-06-01'),
    true
  )
  check(
    'the remove-mode store adapter keeps the other X-ABDATE',
    removeAlice.custom.some((item) => item.key === 'X-ABDATE' && item.value === '2020-07-02'),
    true
  )
  check(
    'the remove-mode store adapter does not write the anniversary into 3.0',
    removeAlice.unknownLines.includes('ANNIVERSARY:2019-06-01'),
    false
  )
  check('the remove-mode store adapter creates one undo step', history.canUndo(), true)
}

console.log('\n== phone normalization: country table ==')
{
  const isos = new Set(COUNTRY_CALLING_CODES.map((country) => country.iso))
  check('the country table is not empty', COUNTRY_CALLING_CODES.length >= 200, true)
  check('every country has a unique ISO code', isos.size, COUNTRY_CALLING_CODES.length)
  check(
    'every ISO code is two uppercase letters',
    COUNTRY_CALLING_CODES.every((country) => /^[A-Z]{2}$/.test(country.iso)),
    true
  )
  check(
    'every country has a name',
    COUNTRY_CALLING_CODES.every((country) => typeof country.name === 'string' && country.name.length > 0),
    true
  )
  check(
    'every calling code is numeric',
    COUNTRY_CALLING_CODES.every((country) => /^[1-9][0-9]{0,3}$/.test(country.code)),
    true
  )
  check(
    'every trunk is null, empty, or one or two digits',
    COUNTRY_CALLING_CODES.every(
      (country) =>
        country.trunk === null ||
        country.trunk === '' ||
        (typeof country.trunk === 'string' && /^[0-9]{1,2}$/.test(country.trunk))
    ),
    true
  )
  check(
    'every keepTrunk is a boolean',
    COUNTRY_CALLING_CODES.every((country) => typeof country.keepTrunk === 'boolean'),
    true
  )

  const anchors = {
    US: ['1', ''],
    CA: ['1', ''],
    GB: ['44', '0'],
    DE: ['49', '0'],
    IN: ['91', '0'],
    MY: ['60', '0'],
    AU: ['61', '0'],
    FR: ['33', '0'],
    JP: ['81', '0'],
    BR: ['55', '0'],
    IT: ['39', '0'],
  }
  for (const [iso, [code, trunk]] of Object.entries(anchors)) {
    check(`${iso} has calling code ${code}`, findCountry(iso)?.code, code)
    check(`${iso} has trunk ${JSON.stringify(trunk)}`, findCountry(iso)?.trunk, trunk)
  }
  check('Italy keeps the leading zero', findCountry('IT')?.keepTrunk, true)
  check(
    'every NANP entry has no trunk prefix',
    COUNTRY_CALLING_CODES.filter((country) => country.code === '1').every(
      (country) => country.trunk === '' && country.keepTrunk === false
    ),
    true
  )
  check('there is more than one NANP country', COUNTRY_CALLING_CODES.filter((c) => c.code === '1').length > 20, true)
  check('ISO lookup is case-insensitive', findCountry('my')?.name, 'Malaysia')
  check('an unknown ISO code returns null', findCountry('ZZ'), null)
  check('an empty ISO code returns null', findCountry(''), null)
  check('a __proto__ ISO code returns null', findCountry('__proto__'), null)
  check('countryLabel formats the picker text', countryLabel(findCountry('MY')), '+60 Malaysia')
  check('countryLabel tolerates null', countryLabel(null), '')
  check('the country filter matches a name', filterCountries('malaysia').some((c) => c.iso === 'MY'), true)
  check('the country filter matches a calling code', filterCountries('60').some((c) => c.iso === 'MY'), true)
  check('the country filter matches a plus code', filterCountries('+60').some((c) => c.iso === 'MY'), true)
  check('the country filter matches an ISO code', filterCountries('my').some((c) => c.iso === 'MY'), true)
  check('an empty filter lists every country', filterCountries('').length, COUNTRY_CALLING_CODES.length)
  check('an odd filter returns nothing', filterCountries('__proto__').length, 0)
  check('the filter limit is applied', filterCountries('', 5).length, 5)
  check('country table handling does not pollute Object.prototype', Object.prototype.polluted === undefined, true)
}

console.log('\n== phone normalization: normalizePhone ==')
{
  const np = (value, options) => normalizePhoneValue(value, options)

  const clean = np('(555) 123-4567', { cleanSeparators: true })
  check('cleaning removes spaces, brackets, and dashes', clean.result, '5551234567')
  check('cleaning reports changed', clean.status, 'changed')
  check('cleaning reports its reason', clean.reason, 'cleaned separators')
  check(
    'cleaning removes a non-breaking space',
    np(`0123\u00a0456\u00a0789`, { cleanSeparators: true }).result,
    '0123456789'
  )
  check(
    'cleaning keeps a leading plus',
    np('+60 12 345 6789', { cleanSeparators: true }).result,
    '+60123456789'
  )
  check(
    'cleaning removes dots and en dashes',
    np('44.20\u20137946-0958', { cleanSeparators: true }).result,
    '442079460958'
  )
  check('an already clean value is unchanged', np('0123456789', { cleanSeparators: true }).status, 'unchanged')
  check('no option selected leaves the value unchanged', np('0123 456 789', {}).status, 'unchanged')
  check('no option selected reports a reason', np('0123 456 789', {}).reason, 'no option selected')

  check(
    'Malaysia national number becomes +60',
    np('0123 456 789', { defaultIso: 'MY', toInternational: true }).result,
    '+60123456789'
  )
  check(
    'United Kingdom national number becomes +44',
    np('020 7946 0958', { defaultIso: 'GB', toInternational: true }).result,
    '+442079460958'
  )
  check(
    'Germany national number becomes +49',
    np('030 123456', { defaultIso: 'DE', toInternational: true }).result,
    '+4930123456'
  )
  check(
    'France national number becomes +33',
    np('01 23 45 67 89', { defaultIso: 'FR', toInternational: true }).result,
    '+33123456789'
  )
  check(
    'India national number becomes +91',
    np('098765 43210', { defaultIso: 'IN', toInternational: true }).result,
    '+919876543210'
  )
  check(
    'Australia national number becomes +61',
    np('(02) 1234 5678', { defaultIso: 'AU', toInternational: true }).result,
    '+61212345678'
  )
  check(
    'Japan national number becomes +81',
    np('090-1234-5678', { defaultIso: 'JP', toInternational: true }).result,
    '+819012345678'
  )
  check(
    'Brazil national number becomes +55',
    np('011 91234-5678', { defaultIso: 'BR', toInternational: true }).result,
    '+5511912345678'
  )
  check(
    'Italy keeps the leading zero after +39',
    np('06 1234 5678', { defaultIso: 'IT', toInternational: true }).result,
    '+390612345678'
  )
  check(
    'a NANP 10-digit number becomes +1',
    np('(555) 123-4567', { defaultIso: 'US', toInternational: true }).result,
    '+15551234567'
  )
  check(
    'a NANP 11-digit number starting with 1 becomes +',
    np('1 416 555 0123', { defaultIso: 'CA', toInternational: true }).result,
    '+14165550123'
  )
  check(
    'a leading 00 becomes +',
    np('0044 20 7946 0958', { toInternational: true }).result,
    '+442079460958'
  )
  check(
    'an already international number is kept',
    np('+44 20 7946 0958', { toInternational: true }).result,
    '+442079460958'
  )
  check(
    'a national number with no country is skipped',
    np('0123 456 789', { toInternational: true }).status,
    'skipped'
  )
  check(
    'a national number with no country names the reason',
    np('0123 456 789', { toInternational: true }).reason,
    'country cannot be determined'
  )
  check(
    'a country with an unknown trunk is skipped',
    np('612345', { defaultIso: 'AD', toInternational: true }).reason,
    'country cannot be determined'
  )
  check(
    'a number without the expected trunk is skipped',
    np('12345678', { defaultIso: 'MY', toInternational: true }).reason,
    'country cannot be determined'
  )
  check(
    'a short NANP number is skipped',
    np('555123456', { defaultIso: 'US', toInternational: true }).reason,
    'country cannot be determined'
  )
  check(
    'a country with no trunk prefix still gets +code',
    np('912 345 678', { defaultIso: 'ES', toInternational: true }).result,
    '+34912345678'
  )
  check(
    'cleaning and internationalizing work together',
    np('0123 456 789', { defaultIso: 'MY', cleanSeparators: true, toInternational: true }).result,
    '+60123456789'
  )

  const skipCases = [
    ['1-202-555-01AB', 'contains letters'],
    ['0123 456 789 x123', 'extension'],
    ['0123 456 789 ext. 45', 'extension'],
    ['0123 456 789;ext=99', 'extension'],
    ['0123 456 789 #123', 'service or USSD code'],
    ['555-123-4567,,8', 'pause or wait character'],
    ['555-123-4567;12', 'pause or wait character'],
    ['*123#', 'service or USSD code'],
    ['12345', 'too few digits'],
    ['0123/456789', 'unrecognized format'],
  ]
  for (const [value, reason] of skipCases) {
    const result = np(value, { defaultIso: 'MY', cleanSeparators: true, toInternational: true })
    check(`skip "${value}"`, result.status, 'skipped')
    check(`skip reason for "${value}"`, result.reason, reason)
    check(`skip keeps "${value}" exactly`, result.result, value)
  }

  check('an empty value is skipped', np('', { cleanSeparators: true }).reason, 'empty value')
  check('a whitespace value is skipped', np('   ', { cleanSeparators: true }).reason, 'empty value')
  check('null is skipped without throwing', np(null, { cleanSeparators: true }).status, 'skipped')
  check('a number input does not throw', np(123456789, { cleanSeparators: true }).status, 'unchanged')

  const telConverted = np('tel:0123 456 789', { defaultIso: 'MY', toInternational: true })
  check('a tel: prefix is kept', telConverted.result, 'tel:+60123456789')
  check('a tel: prefix is processed after the prefix', telConverted.status, 'changed')
  const telSkipped = np('tel:1-202-555-01AB', { cleanSeparators: true })
  check('a skipped tel: value is left exactly as it was', telSkipped.result, 'tel:1-202-555-01AB')
  check('a tel: extension is skipped', telSkipped.reason, 'contains letters')

  const options = { defaultIso: 'MY', cleanSeparators: true, toInternational: true }
  const first = np('0123 456 789', options)
  const second = np(first.result, options)
  check('a second run changes nothing', second.status, 'unchanged')
  check('a second run keeps the value', second.result, first.result)
  const firstClean = np('(555) 123-4567', { cleanSeparators: true })
  check('cleaning is idempotent', np(firstClean.result, { cleanSeparators: true }).status, 'unchanged')

  check(
    'a 1 MB separator line is handled without backtracking',
    np('1-'.repeat(512 * 1024), { cleanSeparators: true }).result.length,
    512 * 1024
  )
  check(
    'a 1 MB letter line is skipped',
    np('1'.repeat(512 * 1024) + 'A'.repeat(512 * 1024), { cleanSeparators: true }).status,
    'skipped'
  )
  check(
    'a __proto__ ISO does not break normalization',
    np('0123 456 789', { defaultIso: '__proto__', toInternational: true }).status,
    'skipped'
  )
  check('normalizePhone does not pollute Object.prototype', Object.prototype.polluted === undefined, true)
}

console.log('\n== phone normalization: plan, preview, label ==')
{
  const contacts = [
    plainContact({
      id: 'c-phone-a',
      fn: 'Phone A',
      tel: [
        { id: 't-a1', value: '0123 456 789', type: 'CELL', label: 'Mobile' },
        { id: 't-a2', value: 'keep me', type: 'HOME' },
      ],
    }),
    plainContact({
      id: 'c-phone-b',
      fn: 'Phone B',
      tel: [{ id: 't-b1', value: '+60 12 345 6789', type: 'WORK' }],
    }),
    plainContact({ id: 'c-phone-c', fn: 'Phone C', tel: [] }),
  ]

  const plan = buildPhonePlan(contacts, { defaultIso: 'MY', toInternational: true })
  check('the plan changes two numbers', plan.counts.changed, 2)
  check('the plan skips one number', plan.counts.skipped, 1)
  check('the plan leaves no number unchanged', plan.counts.unchanged, 0)
  check('the plan touches two contacts', plan.counts.contacts, 2)
  check('the plan replaces only changed contacts', plan.replacements.size, 2)
  check('an untouched contact is not replaced', plan.replacements.has('c-phone-c'), false)
  const plannedA = plan.replacements.get('c-phone-a')
  check('the planned order is kept', plannedA.length, 2)
  check('the planned value is converted', plannedA[0].value, '+60123456789')
  check('the phone type is preserved', plannedA[0].type, 'CELL')
  check('the phone label is preserved', plannedA[0].label, 'Mobile')
  check('the skipped phone keeps its value', plannedA[1].value, 'keep me')
  check('the skipped phone keeps its object', plannedA[1], contacts[0].tel[1])

  const preview = buildPhonePreview(contacts, { defaultIso: 'MY', toInternational: true })
  check('the preview counts every phone', preview.total, 3)
  check('the preview lists changed rows', preview.rows.length, 2)
  check('the preview totals the changes', preview.counts.changed, 2)
  check('the preview groups skipped numbers', preview.skipped.length, 1)
  check('the skipped group names its reason', preview.skipped[0].reason, 'contains letters')
  check('the skipped group counts its numbers', preview.skipped[0].count, 1)
  check('the skipped group shows an example', preview.skipped[0].examples[0], 'keep me')
  check('the preview row shows before and after', preview.rows[0].after, '+60123456789')
  check('the preview respects its row limit', buildPhonePreview(contacts, { defaultIso: 'MY', toInternational: true }, 1).rows.length, 1)
  check('the preview total is not limited', buildPhonePreview(contacts, { defaultIso: 'MY', toInternational: true }, 1).total, 3)
  check('the apply label counts numbers and contacts', formatPhoneApplyLabel(preview.counts), 'Apply (2 numbers in 2 contacts)')
  check('the singular apply label is correct', formatPhoneApplyLabel({ changed: 1, contacts: 1 }), 'Apply (1 number in 1 contact)')
  check('the empty apply label is correct', formatPhoneApplyLabel({}), 'Apply (0 numbers in 0 contacts)')

  const protoContact = plainContact({
    id: '__proto__',
    tel: [{ id: 't-proto', value: '0123 456 789', type: 'CELL' }],
  })
  const protoPlan = buildPhonePlan([protoContact], { defaultIso: 'MY', toInternational: true })
  check('a __proto__ contact id works in the plan', protoPlan.replacements.get('__proto__')[0].value, '+60123456789')
  check('the plan does not pollute Object.prototype', Object.prototype.polluted === undefined, true)
}

console.log('\n== phone normalization: store ==')
{
  const phoneText =
    vcard(
      'Phone One',
      'item1.TEL;TYPE=CELL:0123 456 789\nitem1.X-ABLabel:Mobile\nTEL;TYPE=HOME:keep me\n'
    ) +
    vcard('Phone Two', 'TEL;TYPE=WORK:+60 12 345 6789\n') +
    vcard('Phone Three', 'TEL;TYPE=CELL:0123456789\n')

  files.set([])
  activeFileId.set(null)
  selection.set(new Map())
  history.clear()
  await loadFiles([new FakeFile('phones-store.vcf', phoneText)])
  const file = get(files).find((f) => f.name === 'phones-store.vcf')
  const [one, two, three] = file.contacts
  const rawOne = one.raw
  history.clear()

  let notifications = 0
  const unsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const counts = normalizePhonesForContacts(file.id, [one.id, two.id], {
    defaultIso: 'MY',
    toInternational: true,
  })
  unsubscribe()

  const after = get(files).find((f) => f.id === file.id)
  const afterOne = after.contacts.find((c) => c.id === one.id)
  const afterTwo = after.contacts.find((c) => c.id === two.id)
  const afterThree = after.contacts.find((c) => c.id === three.id)

  check('the store changes two numbers', counts.changed, 2)
  check('the store skips one number', counts.skipped, 1)
  check('the store changes two contacts', counts.contacts, 2)
  check('the store performs one files update', notifications, 1)
  check('the store converts the phone value', afterOne.tel[0].value, '+60123456789')
  check('the store keeps the phone type', afterOne.tel[0].type.toLowerCase(), 'cell')
  check('the store keeps the phone label', afterOne.tel[0].label, 'Mobile')
  check('the store keeps phone order', afterOne.tel.length, 2)
  check('the store keeps the skipped phone', afterOne.tel[1].value, 'keep me')
  check('the store converts the second contact', afterTwo.tel[0].value, '+60123456789')
  check('the store marks a changed contact edited', afterOne.edited, true)
  check('the store keeps the original raw snapshot', afterOne.raw, rawOne)
  check('the store leaves an out-of-scope contact alone', afterThree, three)
  check('the store makes the file dirty', isDirty(after), true)
  check('the store creates one undo step', history.canUndo(), true)
  check('the store labels the undo step', history.labels().undo, 'Normalize phone numbers in 2 contacts')

  undo()
  check(
    'undo restores the original phone',
    get(files).find((f) => f.id === file.id).contacts.find((c) => c.id === one.id).tel[0].value,
    '0123 456 789'
  )
  redo()
  check(
    'redo converts the phone again',
    get(files).find((f) => f.id === file.id).contacts.find((c) => c.id === one.id).tel[0].value,
    '+60123456789'
  )

  history.clear()
  notifications = 0
  const againUnsubscribe = files.subscribe(() => notifications++)
  notifications = 0
  const again = normalizePhonesForContacts(file.id, [one.id, two.id], {
    defaultIso: 'MY',
    toInternational: true,
  })
  againUnsubscribe()
  check('a second store run changes nothing', again.changed, 0)
  check('a second store run leaves no undo step', history.canUndo(), false)
  check('a second store run performs no files update', notifications, 0)

  files.set([])
  activeFileId.set(null)
  history.clear()
  await loadFiles([new FakeFile('phones-all.vcf', phoneText)])
  const allFile = get(files).find((f) => f.name === 'phones-all.vcf')
  const allCounts = normalizePhonesForContacts(allFile.id, null, {
    defaultIso: 'MY',
    toInternational: true,
  })
  check('a null scope applies to every contact', allCounts.contacts, 3)
  check('a null scope counts every changed number', allCounts.changed, 3)
  check('a null scope still skips extensions', allCounts.skipped, 1)

  const noScope = normalizePhonesForContacts(allFile.id, [], { defaultIso: 'MY', toInternational: true })
  check('an empty selected scope is a no-op', noScope.changed, 0)
  check(
    'an unknown file is a no-op',
    normalizePhonesForContacts('missing-phone-file', null, { defaultIso: 'MY', toInternational: true }).changed,
    0
  )
  check(
    'no options is a no-op',
    normalizePhonesForContacts(allFile.id, null, {}).changed,
    0
  )
  const missing = normalizePhonesForContacts(allFile.id, ['missing-contact'], {
    defaultIso: 'MY',
    toInternational: true,
  })
  check('a scope with no matching contact is a no-op', missing.changed, 0)

  const exportedFile = get(files).find((f) => f.id === allFile.id)
  const exportedText = serializeVCardFile(exportedFile.contacts)
  const reparsed = parseVCardFile(exportedText).contacts
  check('export keeps the normalized phone', reparsed[0].tel[0].value, '+60123456789')
  check(
    'export keeps the phone type',
    reparsed[0].tel[0].type.toLowerCase().includes('cell'),
    true
  )
  check('export keeps the skipped phone', reparsed[0].tel[1].value, 'keep me')
  check('export keeps every phone', reparsed.reduce((n, c) => n + c.tel.length, 0), 4)
}

console.log('\n== phone normalization: fixture ==')
{
  const phoneText = readFileSync(new NodeURL('../examples/phones.vcf', import.meta.url), 'utf8')
  const parsed = parseVCardFile(phoneText)
  const values = parsed.contacts.flatMap((contact) => contact.tel.map((tel) => tel.value))
  const sourcePhoneCount = parsed.contacts.reduce((n, contact) => n + contact.tel.length, 0)

  check('phones.vcf parses every card', parsed.contacts.length, 16)
  check('phones.vcf has a national Malaysian number', values.includes('0110 000 001'), true)
  check('phones.vcf has a formatted US number', values.includes('(202) 555-0110'), true)
  check('phones.vcf has a 00-prefixed number', values.includes('0044 7700 900123'), true)
  check('phones.vcf has an international number', values.includes('+44 20 7946 0958'), true)
  check('phones.vcf has a tel: value', values.includes('tel:+60 11-000 0002'), true)
  check('phones.vcf has an extension', values.includes('202-555-0110 x123'), true)
  check('phones.vcf has an ext value', values.includes('202-555-0110 ext. 45'), true)
  check('phones.vcf has a letter number', values.includes('1-202-555-01AB'), true)
  check('phones.vcf has a short code', values.includes('00000'), true)
  check('phones.vcf has a USSD code', values.includes('*00000#'), true)
  check('phones.vcf has a grouped labeled phone', parsed.contacts.some((c) => c.tel.some((t) => t.label === 'Mobile')), true)

  const plan = buildPhonePlan(parsed.contacts, { cleanSeparators: true })
  const normalized = parsed.contacts.map((contact) => {
    const tel = plan.replacements.get(contact.id)
    return tel ? { ...contact, tel } : contact
  })
  const reparsed = parseVCardFile(serializeVCardFile(normalized)).contacts
  const reparsedValues = reparsed.flatMap((contact) => contact.tel.map((tel) => tel.value))
  check('normalizing the fixture changes something', plan.counts.changed > 0, true)
  check('the fixture round trip keeps every phone', reparsedValues.length, sourcePhoneCount)
  check(
    'the fixture round trip keeps every value',
    reparsedValues.join('\u0000'),
    normalized.flatMap((contact) => contact.tel.map((tel) => tel.value)).join('\u0000')
  )
  check(
    'the fixture round trip keeps the extension value',
    reparsedValues.includes('202-555-0110 x123'),
    true
  )

  const protoText = vcard(
    'Proto Phone',
    'TEL;TYPE=CELL:0123 456 789\nitem__proto__.TEL;TYPE=HOME:012 345 6789\nitem__proto__.X-ABLabel:Other\nX-__proto__:value\nCATEGORIES:__proto__\n'
  )
  const protoContact = parseVCardFile(protoText).contacts[0]
  const protoNormalized = buildPhonePlan([protoContact], { defaultIso: 'MY', toInternational: true })
  check('a __proto__ group does not block phone normalization', protoNormalized.counts.changed, 2)
  check(
    'a __proto__ group keeps its phone value',
    protoNormalized.replacements.get(protoContact.id)[1].value,
    '+60123456789'
  )
  check('the fixture does not pollute Object.prototype', Object.prototype.polluted === undefined, true)
}

console.log('\n== vCard 4.0 export and import/export checks ==')
{
  const vcard4Text = readFileSync(new NodeURL('../examples/vcard4.vcf', import.meta.url), 'utf8')
  const brokenText = readFileSync(new NodeURL('../examples/broken.vcf', import.meta.url), 'utf8')

  // ---- byte decoding: BOMs only, no guessing ----
  function utf16Bytes(text, littleEndian) {
    const out = []
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      if (littleEndian) out.push(code & 0xff, code >> 8)
      else out.push(code >> 8, code & 0xff)
    }
    return new Uint8Array(out)
  }

  const bomPlain = vcard('BOM Person 😀')
  const bomUtf8Body = new TextEncoder().encode(bomPlain)
  const bomUtf8 = new Uint8Array(bomUtf8Body.length + 3)
  bomUtf8.set([0xef, 0xbb, 0xbf])
  bomUtf8.set(bomUtf8Body, 3)
  const decodedUtf8 = decodeVcardBytes(bomUtf8)
  check('UTF-8 BOM decodes as UTF-8', decodedUtf8.encoding, 'utf-8')
  check('UTF-8 BOM is removed from the text', decodedUtf8.text, bomPlain)
  check('UTF-8 BOM text has no replacement characters', decodedUtf8.replacementCount, 0)

  const leBody = utf16Bytes(bomPlain, true)
  const bomLe = new Uint8Array(leBody.length + 2)
  bomLe.set([0xff, 0xfe])
  bomLe.set(leBody, 2)
  const decodedLe = decodeVcardBytes(bomLe)
  check('UTF-16LE BOM decodes as UTF-16LE', decodedLe.encoding, 'utf-16le')
  check('UTF-16LE BOM text round trips', decodedLe.text, bomPlain)

  const beBody = utf16Bytes(bomPlain, false)
  const bomBe = new Uint8Array(beBody.length + 2)
  bomBe.set([0xfe, 0xff])
  bomBe.set(beBody, 2)
  const decodedBe = decodeVcardBytes(bomBe)
  check('UTF-16BE BOM decodes as UTF-16BE', decodedBe.encoding, 'utf-16be')
  check('UTF-16BE BOM text round trips', decodedBe.text, bomPlain)

  check('bytes without a BOM decode as UTF-8', decodeVcardBytes(bomUtf8Body).text, bomPlain)
  const brokenBytes = decodeVcardBytes(new Uint8Array([0x41, 0x80, 0x42]))
  check('invalid UTF-8 bytes produce a replacement character', brokenBytes.text.includes('\uFFFD'), true)
  check('replacement characters are counted', brokenBytes.replacementCount, 1)
  check('empty bytes decode to empty text', decodeVcardBytes(new Uint8Array()).text, '')

  // ---- the broken fixture: every code and its line ----
  const brokenCheck = checkVcardText(brokenText)
  check('broken.vcf counts every BEGIN:VCARD', brokenCheck.cards, 13)
  check('broken.vcf counts vCard 3.0 cards', brokenCheck.versions['3.0'], 9)
  check('broken.vcf counts vCard 4.0 cards', brokenCheck.versions['4.0'], 2)
  check('broken.vcf counts unknown-version cards', brokenCheck.versions.unknown, 2)
  check('broken.vcf finds one KIND:group card', brokenCheck.kindGroups, 1)

  const expectedBrokenIssues = [
    ['missing-n', 1],
    ['missing-fn', 5],
    ['missing-version', 9],
    ['unknown-version', 14],
    ['version-not-after-begin', 21],
    ['line-without-colon', 27],
    ['quoted-printable-in-4.0', 33],
    ['charset-in-4.0', 33],
    ['replacement-character', 37],
    ['duplicate-uid', 50],
    ['end-without-begin', 60],
    ['begin-without-end', 61],
    ['nested-begin', 65],
    ['kind-group', 0],
  ]
  for (const [code, line] of expectedBrokenIssues) {
    check(
      `broken.vcf reports ${code} on line ${line}`,
      brokenCheck.issues.some((issue) => issue.code === code && issue.line === line),
      true
    )
  }
  check('broken.vcf has no unreported error except the expected ones', brokenCheck.totals.error, 8)
  check(
    'the import banner uses the exact required wording',
    checkBannerText(brokenCheck.totals.error),
    '8 problems found. Open \'Check file\' for details.'
  )
  check('no banner when there are no errors', checkBannerText(0), '')

  // ---- empty, random, huge, odd and __proto__ input ----
  const emptyCheck = checkVcardText('')
  check('empty input reports empty-file', emptyCheck.issues.some((issue) => issue.code === 'empty-file'), true)
  check('empty input is an error', emptyCheck.totals.error, 1)

  const randomBytes = new Uint8Array(4096)
  let seed = 123456789
  for (let i = 0; i < randomBytes.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    randomBytes[i] = seed & 0xff
  }
  let randomThrew = false
  try {
    checkVcardText(decodeVcardBytes(randomBytes).text)
  } catch {
    randomThrew = true
  }
  check('the checker does not throw on random bytes', randomThrew, false)

  const oneMbLine = `BEGIN:VCARD\nVERSION:3.0\nFN:Long Line\nN:Long;Line;;;\nNOTE:${'x'.repeat(1024 * 1024)}\nEND:VCARD\n`
  let oneMbThrew = false
  try {
    checkVcardText(oneMbLine)
  } catch {
    oneMbThrew = true
  }
  check('the checker handles a 1 MB line', oneMbThrew, false)

  const fiveMbLine = `BEGIN:VCARD\nVERSION:3.0\nFN:${'A'.repeat(5 * 1024 * 1024)}\nN:Big;Line;;;\nEND:VCARD\n`
  let fiveMbThrew = false
  let fiveMbCheck = null
  try {
    fiveMbCheck = checkVcardText(fiveMbLine)
  } catch {
    fiveMbThrew = true
  }
  check('the checker handles a 5 MB single line', fiveMbThrew, false)
  check('the 5 MB card is still counted', fiveMbCheck?.cards, 1)

  const protoCheck = checkVcardText(
    'BEGIN:VCARD\nVERSION:4.0\nFN:__proto__\nN:__proto__;;;;\nUID:__proto__\nKIND:group\nEND:VCARD\n' +
      'BEGIN:VCARD\nVERSION:4.0\nFN:__proto__ two\nN:__proto__;Two;;;\nUID:__proto__\nEND:VCARD\n'
  )
  check('a __proto__ UID is reported as a duplicate', protoCheck.issues.some((issue) => issue.code === 'duplicate-uid'), true)
  check('a __proto__ version key is not inherited', protoCheck.versions['__proto__'] === undefined, true)
  check('the checker does not pollute Object.prototype', Object.prototype.polluted === undefined, true)

  // ---- pure presentation helpers ----
  const fakeIssues = Array.from({ length: 150 }, (_, index) => ({
    severity: 'warning',
    code: 'fake',
    line: index + 1,
    card: 1,
    message: `issue ${index}`,
  }))
  const fakeSummary = summarizeCheck({
    cards: 3,
    versions: { '3.0': 2, '4.0': 1 },
    issues: fakeIssues,
    totals: { error: 2, warning: 1, information: 0 },
    issueCount: 150,
  })
  check('the check dialog shows at most 100 issues', fakeSummary.issues.length, MAX_VISIBLE_ISSUES)
  check('the check dialog states how many issues are hidden', fakeSummary.hiddenIssues, 50)
  check('the check summary sorts versions', fakeSummary.versions.map((entry) => entry.version).join(','), '3.0,4.0')
  check('summarizeCheck tolerates a missing check', summarizeCheck(null).totalIssues, 0)

  // Preserve the default output bytes. The Apple and duplicate fixtures now
  // include the restored custom TYPE, legacy anniversary and required names.
  const baselineHashes = {
    'apple-export.vcf': '3a8160f70453e2298ce5b116e3d5a7444997bc78f89a0ef24854f733d5060203',
    'compare-alpha.vcf': '6048d676f0adf06419168093c3d3d5e5e8f81202d3be9849c2e60c463702c28e',
    'compare-beta.vcf': 'c6935723bc8ba389a4d196cfc52f589be9da87ac938b307868ef45b9cb617e04',
    'compare-gamma.vcf': 'ba7d1152ffe4ecbc68bfd32870103d0916946475285014ec76ea1b8a5338402c',
    'duplicates.vcf': '94c44d83e696bbc9213d18a2a7e1ebddf216ef07bed9cb4eb97d81d2b2f730be',
    'groups.vcf': '15ee4cb2b6269c53a14efaec35ffaf0df9d614733a3f2035575d3c4a1fc771d4',
    'media.vcf': 'f9eb0d1111d377034ea0badb95a674aebd360ac70610e3412cb3deebae596e42',
    'no-uid.vcf': '6729dd478cf42618ede58f3cdad6a7bfb2b37fbf0a5a2660ad2db50c3cf15b60',
    'phones.vcf': '3bd8e7d918b4730cfdc76452909123beb6261f7b1213778872b07916e76c1ee6',
    'sample.vcf': '3d13a0b70578d4e3bc190111b42875586f46106926423472cee6f6198003eb03',
    'vendors.vcf': '08ba0ac508a457d08496eb7ee589fbc1d466790d9a531ca8858ebd87bbede6e4',
  }
  for (const [name, hash] of Object.entries(baselineHashes)) {
    const text = readFileSync(new NodeURL(`../examples/${name}`, import.meta.url), 'utf8')
    const out = serializeVCardFile(parseVCardFile(text).contacts)
    check(`default 3.0 output for ${name} is unchanged`, createHash('sha256').update(out).digest('hex'), hash)
  }

  // ---- 4.0 output rules ----
  const v4Parsed = parseVCardFile(vcard4Text)
  const out4 = serializeVCardFile(v4Parsed.contacts, '4.0')
  const out3From4 = serializeVCardFile(v4Parsed.contacts, '3.0')
  const lines4 = out4.split('\r\n')

  check('vcard4.vcf parses three cards', v4Parsed.contacts.length, 3)
  check('4.0 output starts with BEGIN:VCARD', lines4[0], 'BEGIN:VCARD')
  check('VERSION:4.0 is directly after BEGIN', lines4[1], 'VERSION:4.0')
  check('4.0 output ends with CRLF', out4.endsWith('\r\n'), true)
  check('4.0 output has no bare LF', /(^|[^\r])\n/.test(out4), false)
  check('4.0 output has no lone CR', /\r(?!\n)/.test(out4), false)
  check(
    'every 4.0 physical line is at most 75 octets',
    Math.max(...lines4.filter(Boolean).map((line) => Buffer.byteLength(line, 'utf8'))),
    75
  )
  check('4.0 output has no QUOTED-PRINTABLE', /QUOTED-PRINTABLE/i.test(out4), false)
  check('4.0 output has no CHARSET parameter', /CHARSET/i.test(out4), false)
  check('4.0 PHOTO is a data URI', /^PHOTO:data:image\/jpeg;base64,/m.test(out4), true)
  check('4.0 output writes PREF=1', out4.includes('PREF=1'), true)
  check('4.0 output has no TYPE=PREF', /TYPE=[^;:\r\n]*PREF/i.test(out4), false)
  check('3.0 output from a 4.0 source writes ENCODING=b', /^PHOTO;ENCODING=b;TYPE=JPEG:/m.test(out3From4), true)
  check('3.0 output keeps KIND:group unchanged', /^KIND:group$/m.test(out3From4), true)
  check('3.0 output keeps MEMBER unchanged', /^MEMBER:/m.test(out3From4), true)
  check('3.0 output preserves the date in an extension', /^X-VCARD-MANAGER-ANNIVERSARY:2010-05-20$/m.test(out3From4), true)
  check('3.0 output keeps GENDER unchanged', /^GENDER:M$/m.test(out3From4), true)
  check('4.0 output keeps ANNIVERSARY unchanged', /^ANNIVERSARY:2010-05-20$/m.test(out4), true)

  const internetContact = plainContact({
    fn: 'Internet Person',
    n: { family: 'Person', given: 'Internet', additional: '', prefix: '', suffix: '' },
    email: [{ id: 'e', value: 'internet@example.com', type: 'work, internet' }],
  })
  const internet4 = serializeVCardFile([internetContact], '4.0')
  const internet3 = serializeVCardFile([internetContact], '3.0')
  check('4.0 removes INTERNET from EMAIL', /^EMAIL[^:\r\n]*INTERNET/im.test(internet4), false)
  check('3.0 keeps INTERNET on EMAIL', /INTERNET/i.test(internet3), true)

  const prefContact = plainContact({
    fn: 'Pref Person',
    n: { family: 'Person', given: 'Pref', additional: '', prefix: '', suffix: '' },
    tel: [{ id: 't', value: '+1 555 0101', type: 'cell, pref' }],
  })
  check(
    'a 3.0 TYPE=PREF becomes a 4.0 PREF=1 parameter',
    serializeVCardFile([prefContact], '4.0').includes('TEL;TYPE=CELL;PREF=1:+1 555 0101'),
    true
  )
  check(
    'a 3.0 TYPE=PREF stays TYPE=PREF in 3.0 output',
    serializeVCardFile([prefContact], '3.0').includes('TEL;TYPE=CELL,PREF:+1 555 0101'),
    true
  )
  const prefSource = parseVCardFile(
    'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Pref Source\r\nN:Source;Pref;;;\r\nTEL;TYPE=cell;PREF=1:+1 555 0102\r\nEND:VCARD\r\n'
  ).contacts
  check('a 4.0 PREF=1 is read back into the type', prefSource[0]?.tel?.[0]?.type, 'cell, pref')
  check(
    'a 4.0 PREF=1 survives a 4.0 round trip',
    serializeVCardFile(prefSource, '4.0').includes('TEL;TYPE=CELL;PREF=1:+1 555 0102'),
    true
  )
  check(
    'a 4.0 tel: TEL gets VALUE=uri in 4.0 output',
    serializeVCardFile(v4Parsed.contacts, '4.0').includes('VALUE=uri:tel:'),
    true
  )

  // ---- octet folding on CJK / emoji / accents ----
  const foldContact = plainContact({
    fn: '😀漢é'.repeat(40),
    n: { family: '漢'.repeat(40), given: '😀'.repeat(40), additional: 'é'.repeat(40), prefix: '', suffix: '' },
    note: 'é😀漢'.repeat(80),
    tel: [{ id: 't', value: '漢😀é'.repeat(20), type: 'cell' }],
  })
  for (const version of ['3.0', '4.0']) {
    const folded = serializeVCardFile([foldContact], version)
    const foldedLines = folded.split('\r\n').filter(Boolean)
    check(
      `${version} folding keeps every physical line at 75 octets or less`,
      Math.max(...foldedLines.map((line) => Buffer.byteLength(line, 'utf8'))),
      75
    )
    check(`${version} folding introduces no replacement character`, folded.includes('\uFFFD'), false)
    const back = parseVCardFile(folded).contacts[0]
    check(`${version} folding preserves the full name`, back?.fn, foldContact.fn)
    check(`${version} folding preserves the note`, back?.note, foldContact.note)
    check(`${version} folding preserves the family name`, back?.n?.family, foldContact.n.family)
    check(`${version} folding preserves the phone`, back?.tel?.[0]?.value, foldContact.tel[0].value)
  }

  // ---- four round trips and the export check ----
  const mediaContacts = parseVCardFile(
    readFileSync(new NodeURL('../examples/media.vcf', import.meta.url), 'utf8')
  ).contacts
  const roundTrips = [
    ['3.0', '3.0', mediaContacts],
    ['3.0', '4.0', mediaContacts],
    ['4.0', '3.0', v4Parsed.contacts],
    ['4.0', '4.0', v4Parsed.contacts],
  ]
  for (const [from, to, contacts] of roundTrips) {
    const text = serializeVCardFile(contacts, to)
    const checkResult = checkExportedContacts(contacts, text, to)
    check(`${from} -> ${to} export check has no differences`, checkResult.count, 0)
    check(`${from} -> ${to} re-parses the same number of cards`, parseVCardFile(text).contacts.length, contacts.length)
    check(`${to} output has VERSION directly after BEGIN`, text.split('\r\n')[1], `VERSION:${to}`)
  }

  const mediaText = serializeVCardFile(mediaContacts)
  const damagedText = mediaText.replace('FN:Grace JPEG', 'FN:Grace Damaged')
  const damagedCheck = checkExportedContacts(mediaContacts, damagedText, '3.0')
  check('the export check finds a deliberately damaged field', damagedCheck.count > 0, true)
  check(
    'the damaged field is named in the difference list',
    damagedCheck.differences.some((difference) => difference.label.includes('Full name')),
    true
  )
  const missingCardCheck = checkExportedContacts(mediaContacts, serializeVCardFile(mediaContacts.slice(1)), '3.0')
  check('the export check finds a missing card', missingCardCheck.differences.some((row) => row.label === 'Card count'), true)

  const manyDifferences = Array.from({ length: 70 }, (_, index) => ({
    label: `Difference ${index}`,
    expected: 'a',
    actual: 'b',
  }))
  const differenceSummary = summarizeExportDifferences(manyDifferences)
  check('the export dialog shows at most 50 differences', differenceSummary.rows.length, MAX_VISIBLE_EXPORT_DIFFERENCES)
  check('the export dialog states how many differences are hidden', differenceSummary.hidden, 20)
  check('the export dialog has the required title', differenceSummary.title, 'Export check found 70 differences')

  // ---- store: check result, savedRevision and history ----
  await loadFiles([new FakeFile('vcard4-export.vcf', vcard4Text)])
  const loaded4 = get(files).find((file) => file.name === 'vcard4-export.vcf')
  check('a loaded 4.0 file keeps its check result', loaded4?.check?.cards, 3)
  check('a clean 4.0 file has no check errors', loaded4?.check?.totals?.error, 0)

  const revBefore4 = loaded4.savedRevision
  const historyBefore4 = JSON.stringify(history.labels())
  const started4 = exportOpenFile(loaded4, '4.0')
  const after4 = get(files).find((file) => file.id === loaded4.id)
  check('a 4.0 full export starts', started4, true)
  check('a 4.0 full export marks the file saved', after4.savedRevision, after4.revision)
  check('a 4.0 full export keeps the saved revision', after4.savedRevision, revBefore4)
  check('a 4.0 full export adds no history entry', JSON.stringify(history.labels()), historyBefore4)

  toggleSelect(loaded4.id, loaded4.contacts[0].id)
  const selectedBefore4 = get(files).find((file) => file.id === loaded4.id).savedRevision
  const selectedStarted4 = exportSelectedContacts(loaded4, [loaded4.contacts[0].id], '4.0')
  const selectedAfter4 = get(files).find((file) => file.id === loaded4.id)
  check('a 4.0 selected export starts', selectedStarted4, true)
  check('a 4.0 selected export does not change savedRevision', selectedAfter4.savedRevision, selectedBefore4)
  check('a 4.0 selected export keeps the selection', get(selection).get(loaded4.id)?.has(loaded4.contacts[0].id), true)
  clearSelection(loaded4.id)

  const plan4 = buildFileExportPlan(loaded4, '4.0')
  check('the full export plan reports a clean check', plan4.check.ok, true)
  const selectedPlan4 = buildSelectedExportPlan(loaded4, [loaded4.contacts[0].id], '4.0')
  check('the selected export plan reports a clean check', selectedPlan4.check.ok, true)
  check('the selected export plan never marks the file saved', selectedPlan4.markSaved, false)

  // A contact the writer genuinely cannot reproduce: a forged unknown line
  // that contains a newline splits into two properties on re-parse. The check
  // must catch that and pause the download until the user confirms.
  const badSource = plainContact({
    fn: 'Broken Export',
    n: { family: 'Export', given: 'Broken', additional: '', prefix: '', suffix: '' },
    unknownLines: ['X-A:one\nX-B:two'],
  })
  const contactId4 = get(files).find((file) => file.id === loaded4.id).contacts[0].id
  batchSetField(loaded4.id, [contactId4], 'org', 'Dirty For Pause')
  const dirtyBeforePause = get(files).find((file) => file.id === loaded4.id)
  check('the file is dirty before the paused export', isDirty(dirtyBeforePause), true)
  const savedBeforePause = dirtyBeforePause.savedRevision
  let paused4 = null
  const pausedStarted4 = exportOpenFile(
    { ...dirtyBeforePause, contacts: [badSource] },
    '3.0',
    { onDifferences: (plan) => (paused4 = plan) }
  )
  check('a failing export check pauses the full export', pausedStarted4, false)
  check('a failing export check hands the plan to the caller', paused4?.check?.ok, false)
  check('the paused plan lists the differences', paused4?.check?.count > 0, true)
  check(
    'a paused full export does not mark the file saved',
    get(files).find((file) => file.id === loaded4.id).savedRevision,
    savedBeforePause
  )
  check('the paused full export leaves the file dirty', isDirty(get(files).find((file) => file.id === loaded4.id)), true)

  let pausedSelected4 = null
  const pausedSelectedStarted4 = exportSelectedContacts(
    { id: null, name: 'paused.vcf', contacts: [badSource] },
    [badSource.id],
    '3.0',
    { onDifferences: (plan) => (pausedSelected4 = plan) }
  )
  check('a failing export check pauses the selected export', pausedSelectedStarted4, false)
  check('the selected pause hands the plan to the caller', pausedSelected4?.check?.ok, false)

  const downloadAnyway = downloadExportPlan(paused4)
  const afterAnyway = get(files).find((file) => file.id === loaded4.id)
  check('downloading after a pause starts', downloadAnyway, true)
  check('downloading after a pause marks the file saved', afterAnyway.savedRevision, afterAnyway.revision)

  const utf16File = new FakeFile('utf16-load.vcf', '', bomLe)
  await loadFiles([utf16File])
  const loadedUtf16 = get(files).find((file) => file.name === 'utf16-load.vcf')
  check('loadFiles decodes a UTF-16LE BOM file', loadedUtf16?.contacts?.length, 1)
  check('loadFiles stores the import check for UTF-16 files', loadedUtf16?.check?.cards, 1)

  await loadFiles([new FakeFile('history-check.vcf', vcard('History Check'))])
  const historyFile = get(files).find((file) => file.name === 'history-check.vcf')
  const checkBeforeEdit = historyFile.check
  batchSetField(historyFile.id, [historyFile.contacts[0].id], 'org', 'Check Org')
  undo()
  const historyRestored = get(files).find((file) => file.id === historyFile.id)
  check('undo restores the import check object', historyRestored?.check === checkBeforeEdit, true)

  const newFileId = createNewFile()
  const newFile = get(files).find((file) => file.id === newFileId)
  check('a new empty file has no check field', newFile?.check === undefined, true)
  closeFile(newFileId)
}

console.log('\n== vCard correctness: known failures from AUDIT.md COR-1, COR-2, COR-6, COR-15..COR-22 ==')
{
  // These assertions state the RFC-correct behaviour, so they fail until the
  // parser/writer fixes land. Each label names the AUDIT.md finding.
  const specCard = (lines, version = '3.0') =>
    ['BEGIN:VCARD', `VERSION:${version}`, ...lines, 'END:VCARD', ''].join('\r\n')
  const parseOne = (text) => parseVCardFile(text).contacts[0]

  // COR-1: a nested BEGIN:VCARD must not discard the outer card.
  const nested = parseVCardFile(
    ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Outer', 'BEGIN:VCARD', 'VERSION:3.0', 'FN:Inner', 'END:VCARD', 'END:VCARD', ''].join('\r\n')
  ).contacts
  check('COR-1: a nested BEGIN does not drop the outer card', nested.length, 2)
  check('COR-1: the outer card keeps its FN', nested[0]?.fn, 'Outer')

  // COR-2: a quoted-printable soft line break continues the previous value.
  const softTel = parseOne(
    ['BEGIN:VCARD', 'VERSION:3.0', 'FN:S', 'N:S;;;;', 'TEL;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:555=', '1234', 'END:VCARD', ''].join('\r\n')
  )
  check('COR-2: a soft-broken TEL is joined and decoded', softTel.tel[0]?.value, '5551234')
  const softNote = parseOne(
    ['BEGIN:VCARD', 'VERSION:3.0', 'FN:S', 'N:S;;;;', 'NOTE;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:first line=', 'second line', 'END:VCARD', ''].join('\r\n')
  )
  check('COR-2: a soft-break continuation is not kept as a stray line', softNote.unknownLines.length, 0)

  // COR-6: parameter values may be quoted and may contain ':' and ','.
  const quotedColon = parseOne(specCard(['FN:Q', 'N:Q;;;;', 'TEL;TYPE="a:b":555']))
  check('COR-6: a quoted parameter does not split the value at its colon', quotedColon.tel[0]?.value, '555')
  const quotedTypes = parseOne(specCard(['FN:Q', 'N:Q;;;;', 'TEL;TYPE="voice,cell":555']))
  check('COR-6: quotes are not stored as part of a TYPE value', quotedTypes.tel[0]?.type, 'voice, cell')

  // COR-15: an escaped semicolon inside N is one component's data, not a separator.
  const escapedN = parseOne(specCard(['FN:Jane; Doe', 'N:Doe\\; Smith;Jane;;;']))
  check('COR-15: N family keeps an escaped semicolon', escapedN.n.family, 'Doe; Smith')
  check('COR-15: an escaped semicolon does not shift N given into additional', escapedN.n.given, 'Jane')

  // COR-16: a parameter cozy-vcard does not model must not delete the field.
  const withParams = parseOne(
    specCard([
      'FN:Param Person',
      'N:Person;Param;;;',
      'NOTE;LANGUAGE=en:hello',
      'TITLE;LANGUAGE=fr:Patron',
      'ORG;TYPE=work:Acme',
      'NICKNAME;TYPE=work:Al',
    ])
  )
  check('COR-16: NOTE with a LANGUAGE parameter is kept', withParams.note, 'hello')
  check('COR-16: TITLE with a LANGUAGE parameter is kept', withParams.title, 'Patron')
  check('COR-16: ORG with a TYPE parameter is kept', withParams.org, 'Acme')
  check('COR-16: NICKNAME with a TYPE parameter is kept', withParams.nickname, 'Al')
  const paramFn = parseOne(specCard(['FN;LANGUAGE=en:Param Person', 'N:Person;Param;;;']))
  check('COR-16: FN with a LANGUAGE parameter is kept', paramFn.fn, 'Param Person')

  // COR-17: quoted-printable values on modeled and X- fields are never decoded.
  const qpFields = parseOne(
    specCard([
      'FN:QP Fields',
      'N:Fields;QP;;;',
      'TEL;ENCODING=QUOTED-PRINTABLE:555=2D1234',
      'EMAIL;ENCODING=QUOTED-PRINTABLE:a=40example.org',
      'X-NOTE;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9',
    ])
  )
  check('COR-17: a QP-encoded TEL is decoded', qpFields.tel[0]?.value, '555-1234')
  check('COR-17: a QP-encoded EMAIL is decoded', qpFields.email[0]?.value, 'a@example.org')
  check('COR-17: a QP-encoded X- field is decoded', qpFields.custom[0]?.value, 'José')

  // COR-18: text produced by QP decoding must be escaped before it is written.
  const qpCategories = parseVCardFile(
    specCard(['FN:Cats', 'N:Cats;;;;', 'CATEGORIES;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:A=5C B'], '4.0')
  ).contacts
  const qpCategoriesOut = serializeVCardFile(qpCategories, '4.0')
  check(
    'COR-18: a QP-decoded backslash survives the export',
    getCategories(parseVCardFile(qpCategoriesOut).contacts[0]).join('|'),
    'A\\ B'
  )

  // COR-19: CHARSET may be a quoted-string parameter value.
  const quotedCharsetOut = serializeVCardFile(
    parseVCardFile(
      specCard(['FN:Charset', 'N:Charset;;;;', 'CATEGORIES;ENCODING=QUOTED-PRINTABLE;CHARSET="ISO-8859-1":Jos=E9'], '4.0')
    ).contacts,
    '4.0'
  )
  check('COR-19: a quoted CHARSET parameter is honored', quotedCharsetOut.includes('CATEGORIES:José'), true)

  // COR-20: a BOM before a card other than the first must not blank its fields.
  const bomSecond = parseVCardFile(vcard('First') + '\uFEFF' + vcard('Second', 'TEL:555-0100\n')).contacts
  check('COR-20: a BOM before a later card does not replace its FN', bomSecond[1]?.fn, 'Second')

  // COR-21: ORG's second component (unit/department) must survive the export.
  const orgUnit = parseOne(specCard(['FN:O', 'N:O;;;;', 'ORG:Acme;Sales']))
  check('COR-21: an ORG sub-unit is not silently dropped', serializeVCardFile([orgUnit]).includes('Sales'), true)

  // COR-22: components beyond N's 5 / ADR's 7 must not be silently truncated.
  const overlong = parseOne(specCard(['FN:X', 'N:a;b;c;d;e;f', 'ADR:1;2;3;4;5;6;7;8']))
  const overlongOut = serializeVCardFile([overlong], '3.0')
  check('COR-22: a 6-component N keeps its extra component', overlongOut.includes('N:a;b;c;d;e;f'), true)
  check('COR-22: an 8-component ADR keeps its extra component', overlongOut.includes('ADR:1;2;3;4;5;6;7;8'), true)
}

console.log('\n== vCard correctness: SEC-3, COR-3, COR-7, COR-8, COR-10, COR-12..COR-14, QUAL-1, QUAL-2, QUAL-7 ==')
{
  const specCard = (lines, version = '3.0') =>
    ['BEGIN:VCARD', `VERSION:${version}`, ...lines, 'END:VCARD', ''].join('\r\n')
  const parseOne = (text) => parseVCardFile(text).contacts[0]

  // SEC-3: the writer must not let CR inject a property line.
  const crContact = plainContact({
    id: 'c-cr',
    fn: 'Alice\rX-INJECT:1',
    n: { family: 'Alice', given: '', additional: '', prefix: '', suffix: '' },
  })
  const crOut = serializeVCardFile([crContact])
  check('SEC-3: a CR in FN cannot inject a property line', crOut.includes('\rX-INJECT'), false)
  check('SEC-3: the CR is written as an escaped newline', crOut.includes('FN:Alice\\nX-INJECT:1'), true)
  // A malformed structural marker in the body must not be written back as a
  // second card boundary that truncates the card for lenient readers.
  const markerContact = parseOne(specCard(['FN:M', 'N:M;;;;', 'END:VCARD injected']))
  const markerOut = serializeVCardFile([markerContact])
  check('SEC-3: a body END:VCARD marker cannot add a boundary', markerOut.split('END:VCARD').length - 1, 1)

  // COR-3: a 4.0 data: URI without ;base64 must be percent-decoded and encoded.
  const dataUri = parseOne(specCard(['FN:P', 'N:P;;;;', 'PHOTO:data:image/jpeg,not-base64-bytes'], '4.0'))
  const dataUriOut = serializeVCardFile([dataUri], '3.0')
  check(
    'COR-3: a non-base64 data URI is base64-encoded for 3.0',
    dataUriOut.includes(`PHOTO;ENCODING=b;TYPE=JPEG:${Buffer.from('not-base64-bytes').toString('base64')}`),
    true
  )

  // COR-7: TYPE tokens must be valid (or quoted), including converted labels.
  const badType = parseOne(specCard(['FN:T', 'N:T;;;;', 'TEL;TYPE=a=b<c\\d:555']))
  const badTypeOut = serializeVCardFile([badType])
  const badTypeLine = badTypeOut.split('\r\n').find((line) => line.startsWith('TEL'))
  check('COR-7: an invalid TYPE token is quoted instead of emitted raw', badTypeLine?.startsWith('TEL;TYPE="'), true)
  check('COR-7: the quoted TYPE re-parses', badTypeLine?.includes('"A=B<C\\\\D"'), true)

  // COR-8: FN is optional in 2.1, so its absence is a warning there.
  const twoOne = checkVcardText(
    ['BEGIN:VCARD', 'VERSION:2.1', 'N:Smith;Jane;;;', 'TEL:555-0100', 'END:VCARD', ''].join('\r\n')
  )
  check(
    'COR-8: a 2.1 card without FN reports a warning',
    twoOne.issues.some((issue) => issue.code === 'missing-fn' && issue.severity === 'warning'),
    true
  )
  check(
    'COR-8: a 2.1 card without FN is not an error',
    twoOne.issues.some((issue) => issue.code === 'missing-fn' && issue.severity === 'error'),
    false
  )

  // COR-10: reuse the derived name when the target format requires FN.
  const noFn = parseOne(specCard(['N:Smith;Jane;;;', 'TEL:555-0100'], '2.1'))
  check('COR-10: a synthesized FN is still shown', noFn.fn, 'Jane Smith')
  check('COR-10: the 3.0 export includes the required derived FN', serializeVCardFile([noFn], '3.0').includes('\r\nFN:Jane Smith\r\n'))

  // COR-12: a truncated QP value must not erase the other fields.
  const truncated = parseOne(
    specCard([
      'FN:Alice Smith',
      'N:Smith;Alice;;;',
      'ORG:Acme',
      'TITLE:Dev',
      'NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:=',
    ])
  )
  check(
    'COR-12: FN/N/ORG/TITLE survive a truncated QP line',
    [truncated.fn, truncated.n.family, truncated.org, truncated.title].join('|'),
    'Alice Smith|Smith|Acme|Dev'
  )

  // COR-13: unknown parameters on modeled properties are re-emitted.
  const withExtras = parseOne(
    specCard([
      'FN:Params',
      'N:Params;;;;',
      'TEL;TYPE=VOICE;LANGUAGE=fr;X-FOO=bar:+331234',
      'URL;MEDIATYPE=text/html:https://example.com',
      'ADR;LABEL=here:;;1 St;City;;;',
      'X-CUSTOM;TYPE=ABC;X-P=1:value',
    ])
  )
  const withExtrasOut = serializeVCardFile([withExtras])
  check('COR-13: TEL keeps LANGUAGE and X-FOO', withExtrasOut.includes('LANGUAGE=fr') && withExtrasOut.includes('X-FOO=bar'), true)
  check('COR-13: URL keeps MEDIATYPE', withExtrasOut.includes('MEDIATYPE=text/html'), true)
  check('COR-13: ADR keeps LABEL', withExtrasOut.includes('LABEL=here'), true)
  check('COR-13: an X- field keeps X-P', withExtrasOut.includes('X-P=1'), true)

  // COR-14: one contact missing n/arrays must not abort the whole export.
  let partialOut = ''
  try {
    partialOut = serializeVCardFile([{ fn: 'Partial' }])
  } catch {
    partialOut = ''
  }
  check('COR-14: a contact missing n/arrays still serializes', partialOut.includes('FN:Partial'), true)

  // QUAL-1: the export check must see a changed photo MIME.
  const mimeSource = plainContact({
    id: 'c-mime',
    fn: 'Mime',
    n: { family: 'Mime', given: '', additional: '', prefix: '', suffix: '' },
    unknownLines: ['PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQ'],
  })
  const mimeText = specCard(['FN:Mime', 'N:Mime;;;;', 'PHOTO;ENCODING=b;TYPE=PNG:/9j/4AAQ'])
  check('QUAL-1: a changed photo MIME fails the export check', checkExportedContacts([mimeSource], mimeText, '3.0').ok, false)

  // QUAL-2: ENCODING=b with a non-base64 payload is invalid output.
  const badBase64Source = plainContact({
    id: 'c-b64',
    fn: 'B64',
    n: { family: 'B64', given: '', additional: '', prefix: '', suffix: '' },
    unknownLines: ['PHOTO;ENCODING=b;TYPE=JPEG:AAAA'],
  })
  const badBase64Text = specCard(['FN:B64', 'N:B64;;;;', 'PHOTO;ENCODING=b;TYPE=JPEG:not-base64!!'])
  const badBase64Check = checkExportedContacts([badBase64Source], badBase64Text, '3.0')
  check(
    'QUAL-2: invalid base64 behind ENCODING=b is caught',
    badBase64Check.differences.some((difference) => difference.expected === 'Valid base64 for ENCODING=b'),
    true
  )

  // QUAL-7: a failed check pauses even without an onDifferences callback.
  const malformedSource = plainContact({
    id: 'c-badkey',
    fn: 'Bad Key',
    n: { family: 'Bad', given: 'Key', additional: '', prefix: '', suffix: '' },
    custom: [{ id: 'x-bad', key: 'X:Y', value: 'v' }],
  })
  check(
    'QUAL-7: a failed export check pauses without a callback',
    exportOpenFile({ id: 'f-badkey', name: 'badkey.vcf', contacts: [malformedSource] }),
    false
  )
}

console.log('\n== phone, vendor and media correctness: known failures from AUDIT.md COR-23..COR-36 ==')
{
  // These assertions state the correct behaviour, so they fail until the
  // findings are fixed. Each label names the AUDIT.md finding.
  const specCard = (lines, version = '3.0') =>
    ['BEGIN:VCARD', `VERSION:${version}`, ...lines, 'END:VCARD', ''].join('\r\n')
  const parseOne = (text) => parseVCardFile(text).contacts[0]
  const phone = (value, options) => normalizePhoneValue(value, options)

  // COR-23: a trunk zero inside a +number must not survive cleaning.
  check(
    'COR-23: +44 (0) is cleaned to +44, not +440',
    phone('+44 (0) 20 7946 0958', { cleanSeparators: true }).result,
    '+442079460958'
  )
  check(
    'COR-23: +44 (0) is not double-prefixed when internationalizing',
    phone('+44 (0) 20 7946 0958', { toInternational: true, defaultIso: 'GB' }).result,
    '+442079460958'
  )
  check(
    'COR-23: +33 (0)1 is cleaned to +331',
    phone('+33 (0)1 23 45 67 89', { cleanSeparators: true }).result,
    '+33123456789'
  )

  // COR-24: "00" is not an IDD everywhere, and the remainder must be checked.
  check(
    'COR-24: an AU 0011 prefix is not read as +1',
    phone('0011 44 20 7946 0958', { toInternational: true, defaultIso: 'AU' }).result,
    '+442079460958'
  )
  check(
    'COR-24: an unknown 00 prefix is skipped',
    phone('0021 11 91234-5678', { toInternational: true }).status,
    'skipped'
  )
  check(
    'COR-24: an all-zero 00 value is skipped',
    phone('000000', { toInternational: true }).status,
    'skipped'
  )

  // COR-25: a number that already carries its calling code must not get a second.
  check(
    'COR-25: an SG number that already starts with 65 is not given a second 65',
    phone('6591234567', { toInternational: true, defaultIso: 'SG' }).result,
    '+6591234567'
  )
  check(
    'COR-25: a short ES code is not prefixed with +34',
    phone('116000', { toInternational: true, defaultIso: 'ES' }).status,
    'skipped'
  )
  check(
    'COR-25: a 6-digit NO value is not prefixed with +47',
    phone('123456', { toInternational: true, defaultIso: 'NO' }).status,
    'skipped'
  )

  // COR-26: national dialling conventions beyond "strip one trunk digit".
  check(
    'COR-26: an AR mobile 011 15 is written as +54911',
    phone('011 15 1234-5678', { toInternational: true, defaultIso: 'AR' }).result,
    '+5491112345678'
  )
  check(
    'COR-26: a BR carrier code 021 is not an area code',
    phone('021 11 91234-5678', { toInternational: true, defaultIso: 'BR' }).result,
    '+5511912345678'
  )
  check(
    'COR-26: a BY 8 0 trunk is not kept',
    phone('8 029 123-45-67', { toInternational: true, defaultIso: 'BY' }).result,
    '+375291234567'
  )
  check(
    'COR-26: an IT mobile without a leading zero converts',
    phone('345 123 4567', { toInternational: true, defaultIso: 'IT' }).result,
    '+393451234567'
  )

  // COR-27: a national number must be inside its country's length range.
  check(
    'COR-27: a 6-digit MY value is not a full number',
    phone('012345', { toInternational: true, defaultIso: 'MY' }).status,
    'skipped'
  )
  check(
    'COR-27: a 21-digit MY value is rejected',
    phone('012345678901234567890', { toInternational: true, defaultIso: 'MY' }).status,
    'skipped'
  )

  // COR-28: the calling-code table is missing São Tomé and Príncipe.
  check('COR-28: São Tomé and Príncipe is in the calling-code table', findCountry('ST')?.code, '239')

  // COR-29: vendor detection misattributes Apple and shared Apple keys.
  check('COR-29: X-PHONETIC-FIRST-NAME is not only Android', detectVendor('X-PHONETIC-FIRST-NAME'), 'Apple')
  check('COR-29: X-SOCIALPROFILE is an Apple key', detectVendor('X-SOCIALPROFILE'), 'Apple')
  check('COR-29: X-AIM is an Apple key', detectVendor('X-AIM'), 'Apple')
  check('COR-29: X-MSN is an Apple key', detectVendor('X-MSN'), 'Apple')
  check('COR-29: X-SKYPE is an Apple key', detectVendor('X-SKYPE'), 'Apple')

  // COR-30: an anniversary value must be a real date.
  const invalidAnniversary = parseOne(
    specCard(
      [
        'FN:Inv',
        'N:Inv;;;;',
        'item1.X-ABDATE:2019-13-45',
        'item1.X-ABLabel:_$!<Anniversary>!$_',
      ],
      '4.0'
    )
  )
  check(
    'COR-30: an impossible anniversary date is not converted',
    convertVendorFields([invalidAnniversary], ['anniversary']).total,
    0
  )

  // COR-31: an empty or equal ANNIVERSARY, and multiple dates, must not
  // block or half-apply the conversion.
  const emptyAnniversary = parseOne(
    specCard(
      [
        'FN:Empty',
        'N:Empty;;;;',
        'ANNIVERSARY:',
        'item1.X-ABDATE:2020-07-02',
        'item1.X-ABLabel:_$!<Anniversary>!$_',
      ],
      '4.0'
    )
  )
  check(
    'COR-31: an empty ANNIVERSARY does not block the conversion',
    convertVendorFields([emptyAnniversary], ['anniversary']).total,
    1
  )

  const equalAnniversary = parseOne(
    specCard(
      [
        'FN:Equal',
        'N:Equal;;;;',
        'ANNIVERSARY:2020-07-02',
        'item1.X-ABDATE:2020-07-02',
        'item1.X-ABLabel:_$!<Anniversary>!$_',
      ],
      '4.0'
    )
  )
  const equalOut = convertVendorFields([equalAnniversary], ['anniversary'], { removeOriginals: true })
    .contacts[0]
  check('COR-31: remove mode drops the duplicate vendor anniversary', equalOut.custom.length, 0)

  const twoAnniversaries = parseOne(
    specCard(
      [
        'FN:Two',
        'N:Two;;;;',
        'item1.X-ABDATE:2019-06-01',
        'item1.X-ABLabel:_$!<Anniversary>!$_',
        'item2.X-ABDATE:2020-07-02',
        'item2.X-ABLabel:_$!<Anniversary>!$_',
      ],
      '4.0'
    )
  )
  check(
    'COR-31: two anniversary dates are treated as ambiguous',
    convertVendorFields([twoAnniversaries], ['anniversary']).total,
    0
  )

  // COR-32: the anniversary rule is 4.0-only; a 3.0 card must not gain it.
  const anniversary30 = parseOne(
    specCard([
      'FN:Three',
      'N:Three;;;;',
      'item1.X-ABDATE:2019-06-01',
      'item1.X-ABLabel:_$!<Anniversary>!$_',
    ])
  )
  check(
    'COR-32: a 4.0-only rule does not write ANNIVERSARY into a 3.0 card',
    convertVendorFields([anniversary30], ['anniversary']).counts.anniversary,
    0
  )

  // COR-33: converting the 1604 BDAY must not leave a second BDAY line.
  const twoBirthdays = parseOne(
    specCard(['FN:B', 'N:B;;;;', 'BDAY:1990-01-01', 'BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-15'])
  )
  const birthdayOut = convertVendorFields([twoBirthdays], ['birthday-year']).contacts[0]
  check(
    'COR-33: the 1604 conversion does not leave two BDAY lines',
    birthdayOut.unknownLines.filter((line) => line.toUpperCase().startsWith('BDAY')).length,
    1
  )

  // COR-34: reduced birthdays are valid, and impossible dates are not written.
  check('COR-34: BDAY YYYY-MM is a valid birthday', isValidBirthdayValue('1985-06'), true)
  check('COR-34: BDAY YYYY is a valid birthday', isValidBirthdayValue('1985'), true)
  check('COR-34: an impossible February date is not written', birthdayValueFromInput('2023-02-30', false), '')
  check('COR-34: an impossible month/day is not written', birthdayValueFromInput('2023-13-45', false), '')
  check(
    'COR-34: an impossible date is not written without a year',
    birthdayValueFromInput('2023-02-30', true),
    ''
  )

  // COR-35: the write-side photo cap must match what can be displayed.
  const emptyContact = { unknownLines: [], custom: [], tel: [], email: [], url: [], adr: [] }
  const oversized = new Uint8Array(MAX_UPLOAD_PHOTO_BYTES + 1)
  oversized[0] = 0xff
  oversized[1] = 0xd8
  oversized[2] = 0xff
  check(
    'COR-35: setPhoto rejects bytes above the upload cap',
    setPhoto(emptyContact, oversized) === emptyContact,
    true
  )

  const nearDisplayCap = new Uint8Array(MAX_DISPLAY_PHOTO_BYTES - 1)
  nearDisplayCap.set(fixtureJpeg)
  check(
    'COR-35: a photo accepted for upload can be displayed',
    getPhotoInfo(setPhoto(emptyContact, nearDisplayCap)).kind,
    'embedded'
  )

  // COR-36: truncated signatures, later PHOTO lines and data: URIs.
  const truncatedPhoto = parseOne(specCard(['FN:T', 'N:T;;;;', 'PHOTO;ENCODING=b;TYPE=JPEG:/9j/']))
  check(
    'COR-36: a 3-byte JPEG signature is not an embedded photo',
    getPhotoInfo(truncatedPhoto).kind,
    'invalid'
  )

  const onePixelPng =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const firstInvalid = parseOne(
    specCard([
      'FN:F',
      'N:F;;;;',
      'PHOTO;ENCODING=b;TYPE=JPEG:AAAA',
      `PHOTO;ENCODING=b;TYPE=PNG:${onePixelPng}`,
    ])
  )
  check(
    'COR-36: a valid second PHOTO is used when the first is invalid',
    getPhotoInfo(firstInvalid).kind,
    'embedded'
  )

  const dataUriPhoto = parseOne(
    specCard(['FN:U', 'N:U;;;;', `PHOTO;VALUE=uri:data:image/png;base64,${onePixelPng}`])
  )
  check(
    'COR-36: a base64 data: URI is embedded, not a link',
    getPhotoInfo(dataUriPhoto).kind,
    'embedded'
  )
}

console.log('\n== resource limits: known failures from AUDIT.md SEC-4 and SEC-5 ==')
{
  const toBase64 = (bytes) => Buffer.from(bytes).toString('base64')

  // SEC-4: the parser stops before building a huge file or card.
  const largeFile = 'x'.repeat(MAX_VCARD_FILE_CHARS + 1)
  const largeParse = parseVCardFile(largeFile)
  check('SEC-4: an oversized file is rejected by the parser', largeParse.contacts.length, 0)
  check(
    'SEC-4: the parser warns about the file size',
    largeParse.warnings.some((warning) => /too large/i.test(warning)),
    true
  )

  const manyProperties = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Many', 'N:Many;;;;']
  for (let i = 0; i <= MAX_PROPERTIES_PER_CARD; i++) manyProperties.push(`NOTE:${i}`)
  manyProperties.push('END:VCARD', '')
  const manyParse = parseVCardFile(manyProperties.join('\r\n'))
  check('SEC-4: an over-limit card is skipped', manyParse.contacts.length, 0)
  check(
    'SEC-4: the parser warns about the property count',
    manyParse.warnings.some((warning) => /properties was skipped/i.test(warning)),
    true
  )

  // SEC-4: the checker keeps only a bounded number of lines per card.
  const manyCheckLines = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Many', 'N:Many;;;;']
  for (let i = 0; i <= MAX_CHECK_CARD_LINES; i++) manyCheckLines.push(`NOTE:${i}`)
  manyCheckLines.push('END:VCARD', '')
  const manyCheck = checkVcardText(manyCheckLines.join('\n'))
  check(
    'SEC-4: the checker reports the per-card line cap',
    manyCheck.issues.some((issue) => issue.code === 'card-too-many-properties'),
    true
  )

  const largeCheck = checkVcardText('x'.repeat(MAX_CHECK_FILE_CHARS + 1))
  check(
    'SEC-4: the checker refuses an oversized file',
    largeCheck.issues.some((issue) => issue.code === 'file-too-large'),
    true
  )

  // SEC-4: the writer drops a photo payload that is too large to fold safely.
  const oversizedPhoto = plainContact({
    unknownLines: [`PHOTO;ENCODING=b;TYPE=JPEG:${'A'.repeat(15 * 1024 * 1024)}`],
  })
  check(
    'SEC-4: the writer does not fold an oversized photo',
    serializeVCardFile([oversizedPhoto]).includes('PHOTO'),
    false
  )

  // SEC-5: pixel dimensions are read from the header and capped before decode.
  function pngHeader(width, height) {
    const bytes = new Uint8Array(33)
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    for (let i = 0; i < signature.length; i++) bytes[i] = signature[i]
    bytes[11] = 13
    for (let i = 0; i < 4; i++) bytes[12 + i] = 'IHDR'.charCodeAt(i)
    bytes[16] = (width >>> 24) & 255
    bytes[17] = (width >>> 16) & 255
    bytes[18] = (width >>> 8) & 255
    bytes[19] = width & 255
    bytes[20] = (height >>> 24) & 255
    bytes[21] = (height >>> 16) & 255
    bytes[22] = (height >>> 8) & 255
    bytes[23] = height & 255
    return bytes
  }

  function jpegHeader(width, height) {
    return new Uint8Array([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x11, 0x08,
      (height >> 8) & 255, height & 255,
      (width >> 8) & 255, width & 255,
      0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
      0xff, 0xd9,
    ])
  }

  const bigPng = pngHeader(16000, 16000)
  check('SEC-5: PNG dimensions are read from the header', getImageDimensions(bigPng).width, 16000)
  const bigPngContact = plainContact({
    unknownLines: [`PHOTO;ENCODING=b;TYPE=PNG:${toBase64(bigPng)}`],
  })
  check(
    'SEC-5: an oversized PNG is rejected before display',
    getPhotoInfo(bigPngContact).kind,
    'invalid'
  )

  const bigJpeg = jpegHeader(16000, 16000)
  check('SEC-5: JPEG dimensions are read from the header', getImageDimensions(bigJpeg).height, 16000)
  const photoTarget = plainContact()
  check('SEC-5: setPhoto rejects an oversized JPEG', setPhoto(photoTarget, bigJpeg) === photoTarget, true)
  check(
    'SEC-5: the pixel cap is forty megapixels',
    MAX_PHOTO_PIXELS >= 40_000_000 && MAX_PHOTO_BYTES === MAX_UPLOAD_PHOTO_BYTES,
    true
  )
}

// QUAL-9: only the topmost dialog layer handles Escape.
{
  const { createModalStack } = await import('../src/components/modal.js')
  const stack = createModalStack()
  const outer = { id: 'outer' }
  const inner = { id: 'inner' }

  stack.push(outer)
  check('QUAL-9: a single dialog is the top layer', stack.isTop(outer), true)
  stack.push(inner)
  check('QUAL-9: the topmost dialog handles Escape', stack.isTop(inner), true)
  check('QUAL-9: the dialog behind does not handle Escape', stack.isTop(outer), false)
  stack.remove(inner)
  check('QUAL-9: closing the top dialog leaves the dialog behind on top', stack.isTop(outer), true)
  stack.remove(outer)
  check('QUAL-9: the modal stack is empty after the last close', stack.size(), 0)
}

console.log('\n== personal-use regressions ==')
{
  const legacy = parseVCardFile('BEGIN:VCARD\nVERSION:2.1\nN:Doe;Jane;;;\nEND:VCARD\n').contacts[0]
  check('a converted legacy card has the required FN', serializeVCardFile([legacy]).includes('\r\nFN:Jane Doe\r\n'))
  const renamed = { ...legacy, fn: 'Jane Renamed' }
  check('an edited fallback name survives export', parseVCardFile(serializeVCardFile([renamed])).contacts[0].fn, 'Jane Renamed')
  const incomplete = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nEND:VCARD\r\n'
  check('a missing required FN fails the export check', checkExportedContacts([legacy], incomplete).ok, false)

  const photo = `PHOTO;ENCODING=b;TYPE=JPEG:${'A'.repeat(14 * 1024 * 1024)}`
  const withPhoto = parseVCardFile(vcard('Large photo', `${photo}\n`)).contacts
  const photoCheck = checkExportedContacts(withPhoto, serializeVCardFile(withPhoto))
  check('an oversized imported photo omitted on export is reported', photoCheck.differences.some((item) => item.label.includes('PHOTO')))

  const org = parseVCardFile(vcard('Org', 'ORG;X-PLACE="a:b";ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:Acme;Fin=C3=A4nce\n')).contacts
  const org4 = serializeVCardFile(org, '4.0')
  check('4.0 output has no charset or quoted-printable on preserved ORG', /CHARSET|QUOTED-PRINTABLE/.test(org4), false)
  check('multipart organization values survive 4.0 export', parseVCardFile(org4).contacts[0].org, 'Acme; Finänce')

  const ann = parseVCardFile(vcard('Date', 'ANNIVERSARY:20100601\n').replace('VERSION:3.0', 'VERSION:4.0')).contacts
  const ann3 = serializeVCardFile(ann, '3.0')
  check('3.0 output does not contain the standard 4.0 anniversary property', /^ANNIVERSARY:/m.test(ann3), false)
  check('the anniversary can be restored to standard 4.0 from a 3.0 export', serializeVCardFile(parseVCardFile(ann3).contacts, '4.0').includes('\r\nANNIVERSARY:20100601\r\n'))

  const tel = parseVCardFile(vcard('Phone URI', 'TEL;VALUE=uri;PREF=7:tel:+15550199;ext=42\n').replace('VERSION:3.0', 'VERSION:4.0')).contacts
  check('4.0 export preserves TEL URI separators and preference rank', /TEL;PREF=7;VALUE=uri:tel:\+15550199;ext=42/.test(serializeVCardFile(tel, '4.0')))
  check('a numeric preference survives a 3.0 intermediate export', /TEL;PREF=7;VALUE=uri:/.test(serializeVCardFile(parseVCardFile(serializeVCardFile(tel)).contacts, '4.0')))

  const repeated = parseVCardFile(vcard('Two titles', 'TITLE:Doctor\nTITLE:Professor\n')).contacts
  const repeatedOutput = serializeVCardFile(repeated)
  check('repeated modeled properties keep both values in order', repeatedOutput.match(/^TITLE:[^\r\n]+/gm)?.join('|'), 'TITLE:Doctor|TITLE:Professor')
  const mixed = parseVCardFile(vcard('Mixed group', 'item1.TEL:+15550199\nitem1.X-ABLabel:Cell\nitem3.X-ABDATE:2020-01-01\nitem3.ANNIVERSARY:2020-01-01\n')).contacts
  const mixed4 = serializeVCardFile(mixed, '4.0')
  check('a custom field and an unmodeled property keep their shared group', /^([^.\r\n]+)\.X-ABDATE:2020-01-01\r?\n\1\.ANNIVERSARY:2020-01-01$/m.test(mixed4))
  const withType = parseVCardFile(vcard('Custom type', 'X-ASK;TYPE=work;X-P=1:Some value\n')).contacts
  check('custom fields preserve TYPE and extension parameters', serializeVCardFile(withType).includes('X-ASK;TYPE=WORK;X-P=1:Some value'))
  const withQuotedUid = parseVCardFile(vcard('Quoted UID', 'UID;X-SOURCE="system:one":contact-1\n')).contacts[0]
  check('identity uses the UID value after a quoted colon parameter', getUid(withQuotedUid), 'contact-1')
  const incompleteJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])
  const noDimensions = parseVCardFile(vcard('Photo without a size', 'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4A==\n')).contacts[0]
  check('photo preview requires readable dimensions', getPhotoInfo(noDimensions).kind, 'invalid')
  check('setPhoto rejects a JPEG without readable dimensions', setPhoto(noDimensions, incompleteJpeg) === noDimensions)

  const [multipart] = await loadFiles([new FakeFile('multipart.vcf', vcard('Contact', 'ORG:Acme;Finance\n'))])
  batchSetField(multipart.id, [multipart.contacts[0].id], 'org', 'New Organization')
  const revised = get(files).find((item) => item.id === multipart.id)
  check('editing a multipart organization replaces the old export value', parseVCardFile(serializeVCardFile(revised.contacts)).contacts[0].org, 'New Organization')
  closeFile(multipart.id)

  const from = (uid) => parseVCardFile(vcard('Alex Example', `EMAIL:team@example.com\n${uid ? `UID:${uid}\n` : ''}`)).contacts[0]
  const target = { id: 'target', contacts: [from('alex')] }
  const reference = { id: 'reference', contacts: [...Array.from({ length: 50 }, (_, index) => from(`other-${index}`)), from('')] }
  check('cleanup finds a valid match beyond 50 incompatible candidates', compareForCleanup(target, [reference]).strongRemoveCount, 1)
  check('contact comparison finds a valid match beyond 50 incompatible candidates', compareTwoFiles(target, reference).pairs.length, 1)
  check('the duplicate scan reports a capped candidate bucket', findDuplicateGroups(reference.contacts).limited === true)
  const weakFirst = parseVCardFile(vcard('Someone Else', 'EMAIL:team@example.com\n')).contacts[0]
  const strongSecond = from('alex')
  const compareStrong = compareTwoFiles({ contacts: [weakFirst, strongSecond] }, { contacts: [from('alex')] })
  check('an earlier weak candidate cannot take a later exact UID match', compareStrong.pairs[0]?.a.id, strongSecond.id)

  const originalRead = FileReader.prototype.readAsArrayBuffer
  const oversized = new FakeFile('too-large.vcf', '')
  oversized.size = 100 * 1024 * 1024
  let readOversized = false
  FileReader.prototype.readAsArrayBuffer = function (file) {
    if (file === oversized) readOversized = true
    originalRead.call(this, file)
  }
  try {
    await loadFiles([oversized]).catch(() => {})
    check('oversized input is rejected before FileReader is called', readOversized, false)
  } finally {
    FileReader.prototype.readAsArrayBuffer = originalRead
  }

  const [file] = await loadFiles([new FakeFile('unverified.vcf', vcard('Current'))])
  const { markExported } = await import('../src/lib/file-state.js')
  markExported(file.id)
  requestCloseFile(file.id)
  check('closing an unverified export asks for confirmation', get(pendingClose)?.fileId, file.id)
  cancelClose()
  closeFile(file.id)
}

console.log('\n== pre-release preservation regressions ==')
{
  const encoded = vcard('Quoted encoding', 'NOTE;LANGUAGE="en:US";ENCODING="QUOTED-PRINTABLE":hello=\nworld\n')
  const contact = parseVCardFile(encoded).contacts[0]
  check('quoted-printable soft breaks honor quoted parameters', contact.note, 'helloworld')
  check('the continuation does not become a stray property', contact.unknownLines.length, 0)

  const uri = 'https://example.com/list;a=1,2'
  const urls = parseVCardFile(vcard('URL punctuation', `URL:${uri}\n`)).contacts
  for (const version of ['3.0', '4.0']) {
    check(`vCard ${version} URLs keep URI punctuation on the wire`, serializeVCardFile(urls, version).includes(`\r\nURL:${uri}\r\n`))
  }

  const photo = 'PHOTO:urn:example:portrait'
  const photos = parseVCardFile(vcard('Photo URI', `${photo}\n`).replace('VERSION:3.0', 'VERSION:4.0')).contacts
  check('a non-HTTP photo URI stays a URI on vCard 4.0 export', serializeVCardFile(photos, '4.0').includes(`\r\n${photo}\r\n`))

  const [first, second] = parseVCardFile(
    vcard('Extra detail', 'UID:example\nN:One;Two;;;;First\nADR:1;2;3;4;5;6;7;A\n') +
    vcard('Extra detail', 'UID:example\nN:One;Two;;;;Second\nADR:1;2;3;4;5;6;7;B\n')
  ).contacts
  const groups = findDuplicateGroups([first, second])
  check('extra N components prevent an identical bulk merge', groups[0]?.identical, false)
  const merged = buildMerge([first, second], first.id, { n: second.id })
  check('an explicit name choice keeps the chosen overflow components', merged?.nRawLine, 'N:One;Two;;;;Second')
  check('merge preserves both addresses when only overflow components differ', merged?.adr.length, 2)
  const shortened = serializeVCardFile([first]).replace(';;;;First', ';;;')
  check('export check detects loss of an extra N component', checkExportedContacts([first], shortened).ok, false)

  const overLimit = `BEGIN:VCARD\nVERSION:3.0\n${'NOTE:line\n'.repeat(10_000)}`
  const recovered = parseVCardFile(overLimit + vcard('Second card'))
  check('a nested begin still reports the card dropped at the property cap', recovered.warnings.some((warning) => warning.includes('properties was skipped')))
}

await import('./verify-vcard21.mjs')

console.log('\n== publication blocker regressions ==')
{
  const [office, home, reserved] = parseVCardFile(
    vcard('Contact', 'item1.TEL:5551234\nitem1.X-ABLabel:Office\nitem1.X-TEAM:A\nitem1.IMPP:im:office\n') +
    vcard('Contact', 'item1.TEL:5551234\nITEM1.X-ABLabel:Home\nitem1.X-TEAM:B\nitem1.IMPP:im:home\nitem1.CATEGORIES:Household\n') +
    vcard('Contact', 'item2.TEL:5554444\nitem2.X-TEAM:C\n')
  ).contacts
  const merged = buildMerge([office, home, reserved], office.id)
  const written = serializeVCardFile([merged], '4.0')
  const [reparsed] = parseVCardFile(written).contacts
  const teamFor = (phone) => reparsed.custom.find((item) => item.key === 'X-TEAM' && item.group === phone.group)?.value
  check('colliding groups keep each phone with its original label and custom data',
    reparsed.tel.map((phone) => `${phone.value}:${phone.label ?? ''}:${teamFor(phone)}`).sort().join('|'),
    '5551234:Home:B|5551234:Office:A|5554444::C')
  check('grouped merge keeps the sources intact', home.tel[0]?.group, 'item1')
  const homeGroup = reparsed.tel.find((phone) => phone.label === 'Home')?.group
  check('an unmodeled property stays with its original group', written.includes(`${homeGroup}.IMPP:im:home\r\n`))
  check('a linked category keeps its group', written.includes(`${homeGroup}.CATEGORIES:Household\r\n`))
  check('the export check catches a moved group member',
    checkExportedContacts([merged], written.replace(`${homeGroup}.X-TEAM:B`, 'item1.X-TEAM:B'), '4.0').ok, false)
  check('the grouped merge round trip passes export verification', checkExportedContacts([merged], written, '4.0').ok)
  const [samePhoneA, samePhoneB] = parseVCardFile(
    vcard('Contact', 'item1.TEL:5551234\nitem1.X-TEAM:A\n') +
    vcard('Contact', 'item1.TEL:5551234\nitem1.X-TEAM:B\n')
  ).contacts
  check('equal phone values in distinct groups both survive merge',
    buildMerge([samePhoneA, samePhoneB], samePhoneA.id).tel.length, 2)
  check('identical linked groups deduplicate without adding copies',
    buildMerge([samePhoneA, { ...samePhoneA, id: 'group-copy' }], samePhoneA.id).tel.length, 1)
  const [renamed] = parseVCardFile(vcard('Contact', 'alt.TEL:5551234\nalt.X-TEAM:A\n')).contacts
  check('merging identical cards whose group names differ keeps only one copy',
    buildMerge([samePhoneA, renamed], samePhoneA.id).tel.length, 1)

  const [profile] = parseVCardFile('BEGIN:VCARD\nVERSION:4.0\n' +
    'N;SORT-AS="Doe,Mary":Doe;Mary,Ann;;;\nADR:;;Main St,Suite 2;Town;;;\nNICKNAME:May,Mary\n' +
    'FN;LANGUAGE=fr:Contact\nORG;X-UNIT=1:Acme\nTITLE;ALTID=1:Lead\nNOTE;LANGUAGE=fr:Bonjour\nEND:VCARD\n'
  ).contacts
  for (const version of ['3.0', '4.0']) {
    const output = serializeVCardFile([profile], version)
    check(`${version} preserves structured name, address and nickname lists`,
      ['N;SORT-AS="Doe,Mary":Doe;Mary,Ann;;;', 'ADR:;;Main St,Suite 2;Town;;;', 'NICKNAME:May,Mary'].every((line) => output.includes(`\r\n${line}\r\n`)))
    check(`${version} retains metadata on primary text properties`,
      ['FN;LANGUAGE=fr:Contact', 'ORG;X-UNIT=1:Acme', 'TITLE;ALTID=1:Lead', 'NOTE;LANGUAGE=fr:Bonjour'].every((line) => output.includes(`\r\n${line}\r\n`)))
    check(`${version} preserved properties pass the export check`, checkExportedContacts([profile], output, version).ok)
    check(`${version} export check catches a list changed to one literal comma value`,
      checkExportedContacts([profile], output.replace('Mary,Ann;;;', 'Mary\\,Ann;;;'), version).ok, false)
    check(`${version} export check catches a removed language parameter`,
      checkExportedContacts([profile], output.replace('NOTE;LANGUAGE=fr:', 'NOTE:'), version).ok, false)
  }

  const [firstNote, secondNote] = parseVCardFile(
    vcard('Contact', 'NOTE;LANGUAGE=en:Hello\n') + vcard('Contact', 'NOTE;LANGUAGE=fr:Bonjour\n')
  ).contacts
  const bothNotes = serializeVCardFile([buildMerge([firstNote, secondNote], firstNote.id, { note: NOTE_KEEP_BOTH })], '4.0')
  check('keeping both notes preserves both language associations',
    bothNotes.includes('NOTE;LANGUAGE=en:Hello') && bothNotes.includes('NOTE;LANGUAGE=fr:Bonjour'))
  const edited = createFileFromContacts('text-metadata.vcf', [profile])
  const entry = edited.contacts[0]
  updateContact(edited.id, entry.id, {
    ...entry,
    n: { ...entry.n, family: 'Updated' },
    nickname: 'Updated nickname',
    adr: [{ ...entry.adr[0], type: 'work', city: 'New Town' }],
  })
  batchSetField(edited.id, [entry.id], 'note', 'Au revoir')
  const editedText = serializeVCardFile(get(files).find((file) => file.id === edited.id).contacts, '4.0')
  check('editing a nickname list writes the new nickname', editedText.includes('NICKNAME:Updated nickname'))
  check('editing a note keeps its language parameter', editedText.includes('NOTE;LANGUAGE=fr:Au revoir'))
  check('editing the city and address type keeps the list-valued street', editedText.includes('ADR;TYPE=WORK:;;Main St,Suite 2;New Town;;;'))
  check('editing the family name keeps the list-valued given names and sort parameter',
    editedText.includes('N;SORT-AS="Doe,Mary":Updated;Mary,Ann;;;'))
  check('the edited contact passes export verification',
    checkExportedContacts(get(files).find((file) => file.id === edited.id).contacts, editedText, '4.0').ok)
  closeFile(edited.id)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
