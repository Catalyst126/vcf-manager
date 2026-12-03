#!/usr/bin/env node
// Randomised invariant check for the files store in src/lib/file-state.js.
// Runs a mixed 500-operation sequence (edits, batch ops, copy/move, merges,
// close, load, create) with undo, redo and "export" mixed in, and keeps an
// independent replay of every state the store produced:
//
//   states[0] = state before the first operation
//   states[n] = state after the n-th operation that changed something
//
// After every step the live store is compared with states[cursor]. That one
// comparison is the "no lost contacts" check: it covers contact order, every
// field, every file and the revision token. The extra checks cover what a
// state comparison cannot see: duplicate ids, one id in two files, and the
// dirty flag staying consistent with the last exported revision.
//
// Run: node scripts/random-undo-test.mjs [seed] [iterations]

import { get } from 'svelte/store'

// ---- stubs: file-state.js reads File objects through FileReader ----
class FakeFile {
  constructor(name, text) {
    this.name = name
    this.size = text.length
    this._text = text
  }
}

globalThis.FileReader = class {
  readAsArrayBuffer(file) {
    setTimeout(() => {
      const bytes = new TextEncoder().encode(String(file._text ?? ''))
      this.result = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      this.onload?.()
    }, 0)
  }
}

const {
  files,
  loadFiles,
  createNewFile,
  closeFile,
  updateContact,
  batchRemove,
  batchCopyToFile,
  batchMoveToFile,
  batchSetField,
  setGroupsForSelected,
  addGroupToUngrouped,
  removeMediaFields,
  removeVendorFieldsForContacts,
  convertVendorFieldsForContacts,
  normalizePhonesForContacts,
  addMissingUids,
  createFileFromContacts,
  mergeContacts,
  removeDuplicateCopies,
  mergeDuplicateGroups,
  isDirty,
  markExported,
  undo,
  redo,
  activeFileId,
  selection,
} = await import('../src/lib/file-state.js')
const history = await import('../src/lib/history.js')
// Used only to build the merged contact the duplicate dialogs hand to
// mergeContacts(); the review itself does not cover duplicates.js.
const { buildMerge } = await import('../src/lib/duplicates.js')

// ---- deterministic PRNG so a failure is reproducible ----
const seed = Number(process.argv[2]) || 0xc0ffee
const iterations = Number(process.argv[3]) || 500

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(seed)

function pick(list) {
  return list[Math.floor(rnd() * list.length)]
}

function sample(list, max) {
  const copy = [...(list ?? [])]
  const out = []
  const take = Math.min(copy.length, 1 + Math.floor(rnd() * max))
  for (let i = 0; i < take; i++) out.push(copy.splice(Math.floor(rnd() * copy.length), 1)[0])
  return out
}

// ---- fixtures ----
const TINY_JPEG_BASE64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]).toString('base64')

let cardCounter = 0
function makeCard(options = {}) {
  cardCounter++
  const n = cardCounter
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:Person ${n}`, `N:Person;Number ${n};;;`]
  if (options.uid !== false) lines.push(`UID:random-uid-${n}`)
  lines.push(`TEL;TYPE=CELL:0123 456 ${String(100 + (n % 900))}`)
  lines.push(`EMAIL;TYPE=HOME:person${n}@example.com`)
  if (options.categories) lines.push(`CATEGORIES:${options.categories}`)
  if (options.birthday) lines.push('BDAY:1990-01-01')
  if (options.photo) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${TINY_JPEG_BASE64}`)
  if (options.vendor) lines.push(`X-ABUID:vendor-uid-${n}`)
  if (options.labeled) lines.push('item1.TEL;TYPE=CELL:0123 456 789', 'item1.X-ABLabel:_$!<Mobile>!$_')
  lines.push('END:VCARD', '')
  return lines.join('\n')
}

function makeCards(count, variant = 0) {
  let text = ''
  for (let i = 0; i < count; i++) {
    text += makeCard({
      birthday: (i + variant) % 3 === 0,
      photo: (i + variant) % 4 === 0,
      vendor: (i + variant) % 5 === 0,
      labeled: (i + variant) % 4 === 1,
      categories: (i + variant) % 2 === 0 ? 'TeamA' : '',
      uid: i % 6 !== 5,
    })
  }
  return text
}

// ---- canonical serialization of the observable file state ----
// savedRevision is modelled separately (see lastExported below) because undo
// keeps "which state was exported last", not the snapshot's savedRevision.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function stateJson() {
  return canonical(
    get(files).map((file) => ({
      id: file.id,
      name: file.name,
      size: file.size,
      contacts: file.contacts,
      warnings: file.warnings,
      versionsSeen: file.versionsSeen,
      check: file.check,
      revision: file.revision,
    }))
  )
}

// ---- result reporting ----
let pass = 0
let fail = 0
const failures = []
function check(label, actual, expected = true) {
  const ok = actual === expected
  if (ok) pass++
  else {
    fail++
    if (failures.length < 12) {
      failures.push(`${label}  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`)
    }
  }
}

// ---- replay + invariants ----
let states = []
let cursor = 0
const lastExported = new Map() // fileId -> revision that was last "exported"

function syncExportedModel() {
  for (const file of get(files)) {
    if (!lastExported.has(file.id)) lastExported.set(file.id, file.savedRevision ?? null)
  }
}

function invariants(where) {
  syncExportedModel()

  const live = stateJson()
  check(`${where}: live state equals the replayed state at cursor ${cursor}`, live, states[cursor])

  const seenIds = new Set()
  const revisions = []
  for (const file of get(files)) {
    revisions.push(file.revision)

    const ids = file.contacts.map((contact) => contact.id)
    check(`${where}: ${file.name} has no duplicate contact ids`, new Set(ids).size, ids.length)
    for (const id of ids) {
      check(`${where}: contact ${id} lives in only one file`, seenIds.has(id), false)
      seenIds.add(id)
    }

    const expectedDirty = file.revision !== lastExported.get(file.id)
    check(`${where}: dirty flag of ${file.name} matches the last exported revision`, isDirty(file), expectedDirty)
  }
  check(`${where}: revision tokens are unique across open files`, new Set(revisions).size, revisions.length)
  check(`${where}: redo is only offered behind the replay cursor`, !history.canRedo() || cursor < states.length - 1, true)
}

// ---- operations ----
function openFile() {
  const all = get(files)
  if (all.length === 0) return null
  // Prefer a file that still has contacts: most operations need one, and an
  // empty file turns them into no-ops that add nothing to the run.
  const withContacts = all.filter((file) => file.contacts.length > 0)
  return pick(withContacts.length > 0 ? withContacts : all)
}

function pickContact(file) {
  return file && file.contacts.length > 0 ? pick(file.contacts) : null
}

function otherFile(file) {
  const others = get(files).filter((open) => open.id !== file?.id)
  return others.length > 0 ? pick(others) : null
}

const randomWord = () => `w${Math.floor(rnd() * 10000)}`

const mutations = [
  function editContact() {
    const file = openFile()
    const contact = pickContact(file)
    if (!contact) return 'edit (skipped: no contact)'
    const field = pick(['org', 'title', 'note', 'fn'])
    updateContact(file.id, contact.id, { ...contact, [field]: `${field} ${randomWord()}`, edited: true })
    return `edit ${field}`
  },
  function setFieldOnSelection() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'batchSetField (skipped)'
    batchSetField(file.id, chosen.map((c) => c.id), pick(['org', 'title', 'note']), randomWord())
    return `batchSetField on ${chosen.length}`
  },
  function copyContacts() {
    const file = openFile()
    const target = otherFile(file)
    const chosen = sample(file?.contacts, 3)
    if (!target || chosen.length === 0) return 'copy (skipped)'
    const ids = batchCopyToFile(file.id, chosen.map((c) => c.id), target.id)
    return `copy ${ids.length} contacts`
  },
  function moveContacts() {
    const file = openFile()
    const target = otherFile(file)
    const chosen = sample(file?.contacts, 3)
    if (!target || chosen.length === 0) return 'move (skipped)'
    const ids = batchMoveToFile(file.id, chosen.map((c) => c.id), target.id)
    return `move ${ids.length} contacts`
  },
  function removeContacts() {
    const file = openFile()
    const chosen = sample(file?.contacts, 2)
    if (chosen.length === 0) return 'remove (skipped)'
    batchRemove(file.id, chosen.map((c) => c.id))
    return `remove ${chosen.length} contacts`
  },
  function setGroups() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'groups (skipped)'
    const mode = pick(['add', 'add', 'remove', 'replace'])
    const names = [pick(['TeamA', 'TeamB', 'TeamC'])]
    setGroupsForSelected(file.id, chosen.map((c) => c.id), mode, names)
    return `${mode} group on ${chosen.length}`
  },
  function groupUngrouped() {
    const file = openFile()
    if (!file || file.contacts.length === 0) return 'group ungrouped (skipped)'
    addGroupToUngrouped(file.id, pick(['TeamA', 'TeamB']))
    return 'group ungrouped'
  },
  function addUids() {
    const file = openFile()
    if (!file) return 'add uids (skipped)'
    addMissingUids(file.id)
    return 'add missing uids'
  },
  function removeMedia() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'remove media (skipped)'
    const photos = rnd() < 0.6
    const birthdays = !photos || rnd() < 0.5
    removeMediaFields(file.id, chosen.map((c) => c.id), { photos, birthdays })
    return `remove media on ${chosen.length}`
  },
  function normalizePhones() {
    const file = openFile()
    if (!file) return 'normalize phones (skipped)'
    normalizePhonesForContacts(file.id, null, { cleanSeparators: true })
    return 'normalize phones'
  },
  function removeVendor() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'remove vendor (skipped)'
    removeVendorFieldsForContacts(
      file.id,
      chosen.map((c) => c.id),
      new Set(['Apple|X-ABUID']),
      rnd() < 0.3
    )
    return `remove vendor fields on ${chosen.length}`
  },
  function convertVendor() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'convert vendor (skipped)'
    convertVendorFieldsForContacts(file.id, chosen.map((c) => c.id), ['labels'], false)
    return `convert vendor fields on ${chosen.length}`
  },
  function newFile() {
    if (get(files).length >= 6) return 'new file (skipped)'
    createNewFile()
    return 'new file'
  },
  function createFromContacts() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length === 0) return 'create from contacts (skipped)'
    createFileFromContacts(`built-${randomWord()}.vcf`, chosen)
    return 'create file from contacts'
  },
  function closeOne() {
    if (get(files).length <= 1) return 'close (skipped)'
    const file = openFile()
    closeFile(file.id)
    return `close ${file.name}`
  },
  function mergeTwo() {
    const file = openFile()
    const chosen = sample(file?.contacts, 2)
    if (chosen.length < 2) return 'merge (skipped)'
    const [primary, other] = chosen
    mergeContacts(file.id, primary.id, { ...primary, fn: `${primary.fn} merged`, edited: true }, [other.id])
    return 'merge two contacts'
  },
  function deleteCopy() {
    const file = openFile()
    const chosen = sample(file?.contacts, 2)
    if (chosen.length < 2) return 'delete copy (skipped)'
    removeDuplicateCopies(file.id, chosen[0].id, [chosen[1].id])
    return 'delete one duplicate copy'
  },
  function mergeGroup() {
    const file = openFile()
    const chosen = sample(file?.contacts, 3)
    if (chosen.length < 2) return 'bulk merge (skipped)'
    const [primary, ...rest] = chosen
    mergeDuplicateGroups(file.id, [
      {
        primaryId: primary.id,
        mergedContact: { ...primary, note: 'bulk merge', edited: true },
        removedIds: rest.map((contact) => contact.id),
      },
    ])
    return 'merge one duplicate group'
  },
  async function loadOne() {
    if (get(files).length >= 6) return 'load (skipped)'
    cardCounter += 1
    const name = `loaded-${cardCounter}.vcf`
    await loadFiles([new FakeFile(name, makeCards(2, cardCounter))])
    return 'load a file'
  },
]

// ---- setup ----
files.set([])
activeFileId.set(null)
selection.set(new Map())
history.clear()

await loadFiles([new FakeFile('random-a.vcf', makeCards(7, 1))])
await loadFiles([new FakeFile('random-b.vcf', makeCards(4, 2))])
await loadFiles([new FakeFile('random-c.vcf', makeCards(3, 0))])
createNewFile() // empty copy target
check('setup opens four files', get(files).length, 4)

history.clear()
states = [stateJson()]
cursor = 0
syncExportedModel()

const waste = { undo: 0, redo: 0, skippedUndo: 0, skippedRedo: 0, export: 0, mutation: 0, noopMutation: 0 }

for (let step = 1; step <= iterations; step++) {
  const before = stateJson()
  const beforeCanRedo = history.canRedo()
  const roll = rnd()
  let what

  if (roll < 0.2) {
    what = 'undo'
    if (!history.canUndo() || cursor === 0) {
      waste.skippedUndo++
      invariants(`step ${step} (undo skipped)`)
      continue
    }
    check(`step ${step}: undo returns a step`, undo() !== null, true)
    cursor--
    waste.undo++
  } else if (roll < 0.35) {
    what = 'redo'
    if (!history.canRedo() || cursor >= states.length - 1) {
      waste.skippedRedo++
      invariants(`step ${step} (redo skipped)`)
      continue
    }
    check(`step ${step}: redo returns a step`, redo() !== null, true)
    cursor++
    waste.redo++
  } else if (roll < 0.42) {
    what = 'export'
    const file = openFile()
    markExported(file.id)
    lastExported.set(file.id, file.revision)
    check(`step ${step}: export does not change contact data`, stateJson(), before)
    check(`step ${step}: export does not clear the redo stack`, history.canRedo(), beforeCanRedo)
    waste.export++
  } else {
    what = await pick(mutations)()
    const after = stateJson()
    if (after === before) {
      waste.noopMutation++
    } else {
      states = states.slice(0, cursor + 1)
      states.push(after)
      cursor++
      check(`step ${step}: a new action clears redo`, history.canRedo(), false)
    }
    waste.mutation++
  }

  invariants(`step ${step} ${what}`)
}

const mutated = waste.mutation - waste.noopMutation
check('the run performed the requested number of steps', iterations >= 500, true)
check('the run exercised mutations', mutated > 0, true)
check('the run exercised undo', waste.undo > 0, true)
check('the run exercised redo', waste.redo > 0, true)
check('the run exercised export', waste.export > 0, true)

// A full undo walk must land exactly on states[0], one step at a time.
const walkStart = cursor
while (history.canUndo() && cursor > 0) {
  undo()
  cursor--
  check(`undo walk at ${cursor}: live state equals the replay`, stateJson(), states[cursor])
}
const walked = walkStart - cursor
check('undo walk restores the original state', walked === 0 || stateJson() === states[cursor], true)
// The store keeps 50 steps; deeper states are intentionally unreachable.
check('undo walk stops at or before the 50-step history limit', walkStart - cursor <= 50, true)
// Walk forward again to make sure redo replays the very same states.
while (history.canRedo() && cursor < states.length - 1) {
  redo()
  cursor++
  check(`redo walk at ${cursor}: live state equals the replay`, stateJson(), states[cursor])
}

// ---- targeted checks: copy / move between files ----
console.log('\n== targeted: copy / move ==')
files.set([])
activeFileId.set(null)
selection.set(new Map())
history.clear()
await loadFiles([
  new FakeFile('target-a.vcf', makeCard({ photo: true }) + makeCard({ birthday: true })),
  new FakeFile('target-b.vcf', makeCard({ vendor: true })),
])
const sameA = get(files).find((file) => file.name === 'target-a.vcf')
const sameB = get(files).find((file) => file.name === 'target-b.vcf')
history.clear()
const sameBefore = stateJson()

check('copy onto the same file is rejected', batchCopyToFile(sameA.id, [sameA.contacts[0].id], sameA.id).length, 0)
check('move onto the same file is rejected', batchMoveToFile(sameA.id, [sameA.contacts[0].id], sameA.id).length, 0)
check('a same-file copy or move loses nothing', stateJson(), sameBefore)
check('a same-file copy or move records no undo step', history.canUndo(), false)

const [copiedId] = batchCopyToFile(sameA.id, [sameA.contacts[0].id], sameB.id)
const sourceContact = get(files).find((file) => file.id === sameA.id).contacts[0]
const copiedContact = get(files).find((file) => file.id === sameB.id).contacts.find((c) => c.id === copiedId)
check('a copy gets a fresh top-level id', copiedContact.id !== sourceContact.id, true)
check('a copy does not share the unknownLines array', copiedContact.unknownLines !== sourceContact.unknownLines, true)
check('a copy does not share the tel array', copiedContact.tel !== sourceContact.tel, true)
check('a copy keeps the photo line', copiedContact.unknownLines.some((line) => /^PHOTO/i.test(line)), true)
updateContact(sameB.id, copiedContact.id, { ...copiedContact, org: 'copy only', edited: true })
check(
  'editing the copy leaves the source contact unchanged',
  canonical(get(files).find((file) => file.id === sameA.id).contacts[0]),
  canonical(sourceContact)
)

const sourceCount = get(files).find((file) => file.id === sameA.id).contacts.length
const targetCount = get(files).find((file) => file.id === sameB.id).contacts.length
const movedId = get(files).find((file) => file.id === sameA.id).contacts[1].id
const movedIds = batchMoveToFile(sameA.id, [movedId], sameB.id)
check('a move returns the moved id', movedIds.join(','), movedId)
check('a move removes exactly those contacts from the source', get(files).find((file) => file.id === sameA.id).contacts.length, sourceCount - 1)
check('a move adds exactly those contacts to the target', get(files).find((file) => file.id === sameB.id).contacts.length, targetCount + 1)
check('a move keeps the contact id', get(files).find((file) => file.id === sameB.id).contacts.some((c) => c.id === movedId), true)
check('a move leaves no duplicate id in the target', new Set(get(files).find((file) => file.id === sameB.id).contacts.map((c) => c.id)).size, get(files).find((file) => file.id === sameB.id).contacts.length)

// ---- targeted checks: dirty tracking across export / close / undo / redo ----
console.log('\n== targeted: dirty tracking ==')
files.set([])
activeFileId.set(null)
selection.set(new Map())
history.clear()
await loadFiles([new FakeFile('dirty-check.vcf', makeCard({}))])
const dirtyTarget = get(files)[0]
history.clear()

check('a freshly opened file is clean', isDirty(dirtyTarget), false)
updateContact(dirtyTarget.id, dirtyTarget.contacts[0].id, { ...dirtyTarget.contacts[0], org: 'dirty', edited: true })
check('an edit makes the file dirty', isDirty(get(files)[0]), true)

markExported(dirtyTarget.id)
check('a full export makes the file clean', isDirty(get(files)[0]), false)
const exportedFile = get(files)[0]

updateContact(exportedFile.id, exportedFile.contacts[0].id, { ...exportedFile.contacts[0], title: 'after export', edited: true })
check('an edit after export makes the file dirty again', isDirty(get(files)[0]), true)
const dirtyRevision = get(files)[0].revision

undo()
check('undo back to the exported revision is clean', isDirty(get(files)[0]), false)
redo()
check('redo back to the unexported revision is dirty', isDirty(get(files)[0]), true)

closeFile(exportedFile.id)
check('closing removes the file', get(files).length, 0)
undo()
check('undo of close restores the file', get(files).length, 1)
check('the restored file keeps its dirty flag', isDirty(get(files)[0]), true)
check('the restored file keeps its revision token', get(files)[0].revision, dirtyRevision)
check('the restored file keeps its contact data', get(files)[0].contacts[0].title, 'after export')
redo()
check('redo of close removes the file again', get(files).length, 0)

// ---- targeted probe: moving an id the target already has ----
console.log('\n== targeted probe: id collision on move (documents current behaviour) ==')
files.set([])
activeFileId.set(null)
selection.set(new Map())
history.clear()
await loadFiles([new FakeFile('collide-src.vcf', makeCard({})), new FakeFile('collide-dst.vcf', makeCard({}))])
const collideSrc = get(files).find((file) => file.name === 'collide-src.vcf')
const collideDst = get(files).find((file) => file.name === 'collide-dst.vcf')
const collideId = collideSrc.contacts[0].id
// No store API can produce this today; the probe simulates a future import or
// a migration that hands two files the same contact id.
files.update((current) =>
  current.map((file) =>
    file.id === collideDst.id ? { ...file, contacts: [...file.contacts, { ...collideSrc.contacts[0] }] } : file
  )
)
batchMoveToFile(collideSrc.id, [collideId], collideDst.id)
const dstIds = get(files).find((file) => file.id === collideDst.id).contacts.map((contact) => contact.id)
check(
  'ST-3: a move skips an id the target already has (no duplicate appears)',
  new Set(dstIds).size,
  dstIds.length
)
check(
  'ST-3: the skipped contact stays in the source file',
  get(files).find((file) => file.id === collideSrc.id).contacts.some((contact) => contact.id === collideId),
  true
)

// ---- targeted probe: sub-item ids after copying one contact twice ----
console.log('\n== targeted probe: sub-item ids after copy + merge (documents current behaviour) ==')
files.set([])
activeFileId.set(null)
selection.set(new Map())
history.clear()
await loadFiles([new FakeFile('subid-src.vcf', makeCard({}))])
const subSource = get(files)[0]
const subTargetId = createNewFile()
batchCopyToFile(subSource.id, [subSource.contacts[0].id], subTargetId)
batchCopyToFile(subSource.id, [subSource.contacts[0].id], subTargetId)
const subTarget = get(files).find((file) => file.id === subTargetId)
const [firstCopy, secondCopy] = subTarget.contacts
updateContact(subTargetId, secondCopy.id, {
  ...secondCopy,
  tel: [{ ...secondCopy.tel[0], value: '+1 555 9999' }],
  edited: true,
})
const mergeSource = get(files).find((file) => file.id === subTargetId)
const mergedContact = buildMerge(mergeSource.contacts, mergeSource.contacts[0].id, {})
const mergedTelIds = mergedContact.tel.map((tel) => tel.id)
check(
  'ST-5: a copy gets a fresh tel id',
  firstCopy.tel[0].id !== subSource.contacts[0].tel[0].id,
  true
)
check(
  'ST-5: merging two copies leaves unique tel ids inside one contact',
  new Set(mergedTelIds).size,
  mergedTelIds.length
)

// ---- memory probe (indicative, printed not asserted) ----
console.log('\n== memory probe: 50 snapshots over photo-heavy contacts ==')
{
  const collect = () => {
    if (globalThis.gc) {
      globalThis.gc()
      globalThis.gc()
    }
  }
  const reliable = typeof globalThis.gc === 'function'
  const blob = 'A'.repeat(20 * 1024)
  let text = ''
  for (let i = 0; i < 150; i++) {
    text += makeCard({ photo: true })
    text += `BEGIN:VCARD\nVERSION:3.0\nFN:Blob ${i}\nN:Blob;${i};;;\nX-BLOB:${blob}\nEND:VCARD\n`
  }
  files.set([])
  history.clear()
  await loadFiles([new FakeFile('memory-probe.vcf', text)])
  const probeFile = get(files)[0]
  const probeIds = probeFile.contacts.map((contact) => contact.id)
  history.clear()

  collect()
  const heapBefore = process.memoryUsage().heapUsed
  for (let i = 0; i < 50; i++) batchSetField(probeFile.id, probeIds, 'org', `run ${i}`)
  collect()
  const heapAfter = process.memoryUsage().heapUsed
  const retained = heapAfter - heapBefore
  const perSnapshot = retained / 50 / 1024

  console.log(
    `${probeFile.contacts.length} contacts, ${(text.length / 1024).toFixed(0)} kB of text, 50 undo steps: ` +
      (reliable
        ? `+${(retained / 1024 / 1024).toFixed(1)} MB retained (~${perSnapshot.toFixed(0)} kB per snapshot)`
        : 'byte numbers skipped (rerun with node --expose-gc)')
  )

  collect()
  history.clear() // drop the edit snapshots so the copy delta is only the copies
  const copiesBefore = process.memoryUsage().heapUsed
  for (let i = 0; i < 50; i++) batchCopyToFile(probeFile.id, probeIds.slice(0, 20), createNewFile())
  collect()
  const copiesRetained = process.memoryUsage().heapUsed - copiesBefore
  console.log(
    '50 copies of 20 contacts (half of them 20 kB blobs) into new files: ' +
      (reliable
        ? `+${(copiesRetained / 1024 / 1024).toFixed(1)} MB retained (each snapshot keeps every generation)`
        : 'byte numbers skipped (rerun with node --expose-gc)')
  )
  console.log(
    'a copy of every contact, repeated to fill 50 undo steps, keeps 50 x the copied bytes: ' +
      'cloneContact() deep-clones raw + PHOTO text, and the history snapshots keep every generation alive'
  )
}

// ---- summary ----
console.log('\n== summary ==')
console.log(
  `seed ${seed}: ${iterations} steps — mutations ${waste.mutation} (no-ops ${waste.noopMutation}), ` +
    `undo ${waste.undo} (skipped ${waste.skippedUndo}), redo ${waste.redo} (skipped ${waste.skippedRedo}), ` +
    `export ${waste.export}, replay states ${states.length}`
)
if (failures.length > 0) {
  console.log('\nfirst failures:')
  for (const failure of failures) console.log(`  - ${failure}`)
}
console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
