#!/usr/bin/env node
// Regression check for everything in src/lib that doesn't need a real
// browser: the parser, the writer, and the file-state store's data
// operations (copy/move/batch/selection/ask-flow). It does NOT touch any
// .svelte component — those are UI wiring, verified by reading the code and
// by `npm run build` catching compile errors, not by this script.
//
// Run after changing anything in src/lib/: `npm run verify`.
// Stubs FileReader/localStorage so file-state.js and settings.js — both
// written to be Node-testable on purpose — can run outside a browser.

import { get } from 'svelte/store'

let pass = 0
let fail = 0
function check(label, actual, expected = true) {
  const ok = actual === expected
  console.log(`${ok ? '✓' : '✗ FAIL'} ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`)
  ok ? pass++ : fail++
}

// ---- stubs ----
class FakeFile {
  constructor(name, text) {
    this.name = name
    this.size = text.length
    this._text = text
  }
}
global.FileReader = class {
  readAsText(file) {
    setTimeout(() => {
      this.result = file._text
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

const { parseVCardFile } = await import('../src/lib/vcard-parser.js')
const { serializeVCardFile } = await import('../src/lib/vcard-writer.js')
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
} = await import('../src/lib/file-state.js')
const { settings, updateSetting } = await import('../src/lib/settings.js')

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
  check('2.1 source triggers the lossy-parse warning', p21.warnings.some((w) => w.includes('2.1')))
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

console.log('\n== settings persistence ==')
{
  check('default dragAction is copy', get(settings).dragAction === 'copy')
  updateSetting('dragAction', 'move')
  check('updateSetting updates the store', get(settings).dragAction === 'move')
  check('updateSetting persists to localStorage', JSON.parse(storageBacking['vcard-manager:settings']).dragAction === 'move')
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
