// file-state.js
// Holds the set of currently-open .vcf files. v0.1.0 only renders one panel
// at a time (see routes/index.svelte), but the store already keeps a list
// so v0.2.0 can add side-by-side / tab layouts without changing this shape.

import { writable, derived, get } from 'svelte/store'
import { MAX_VCARD_FILE_CHARS } from './vcard-parser.js'
import { editStructuredLine } from './vcard-writer.js'
import { inspectVcardBytes } from './vcard-check.js'
import { newId } from './id.js'
import { hasUid } from './contact-identity.js'
import { categoriesEqual, combineCategories, getCategories, setCategories } from './categories.js'
import { removeBirthday, removePhoto } from './media-fields.js'
import { removeUnusedGroupPrefixes, removeVendorFields } from './vendor-fields.js'
import { buildPhonePlan } from './phone-normalize.js'
import { convertVendorFields } from './vendor-convert.js'
import { isIdentical } from './duplicates.js'
import * as history from './history.js'

export const MAX_RECOMMENDED_FILES = 5

/** Every operation that records an undo step. verify-core-logic.mjs fails
 * when an exported mutating function is missing from this list. */
export const MUTATING_OPERATIONS = [
  'loadFiles',
  'createNewFile',
  'closeFile',
  'updateContact',
  'batchRemove',
  'batchCopyToFile',
  'batchMoveToFile',
  'batchSetField',
  'setGroupsForSelected',
  'addGroupToUngrouped',
  'removeMediaFields',
  'removeVendorFieldsForContacts',
  'convertVendorFieldsForContacts',
  'normalizePhonesForContacts',
  'addMissingUids',
  'createFileFromContacts',
  'mergeContacts',
  'removeDuplicateCopies',
  'mergeDuplicateGroups',
]

const FIELD_LABELS = {
  fn: 'Full name',
  org: 'Organization',
  title: 'Title',
  note: 'Note',
}

/** SortableJS group name shared by every FilePanel's contact list, so any
 * panel can be a drag source or drop target for any other. */
export const DRAG_GROUP = 'vcard-contacts'

/** 'tabs' shows one active file at a time; 'sideBySide' shows every open
 * file as its own column. Session-only for now — persisting the layout
 * default alongside settings.js is a candidate for a later minor version,
 * not required by the v0.4.0 build-order item (drag-action toggle only). */
export const layoutMode = writable('tabs')

let nextFileId = 1

/** One counter for every revision token in the app — not "+1 per file". A
 * token identifies exactly one state of one file, so v0.13.0 can restore an
 * old token on undo without two states ever sharing a token. */
let nextRevision = 1
function newRevision() {
  return nextRevision++
}

/** Last exported revision for each file id. Kept outside history snapshots so
 * an old snapshot never rewinds which state was exported last. */
const savedRevisionByFileId = new Map()

function rememberSavedRevisions(list) {
  for (const file of list) savedRevisionByFileId.set(file.id, file.savedRevision)
}

/** The history snapshot shape: contacts and revision only. Layout, settings,
 * filters, selection, active file and savedRevision stay out. */
function snapshotFiles(list) {
  rememberSavedRevisions(list)
  return list.map((file) => ({
    id: file.id,
    name: file.name,
    size: file.size,
    contacts: file.contacts,
    warnings: file.warnings,
    versionsSeen: file.versionsSeen,
    check: file.check,
    revision: file.revision,
    savedRevision: file.savedRevision,
    unverifiedExportRevision: file.unverifiedExportRevision ?? null,
  }))
}

/** One atomic files update plus one history step. Returns the current list
 * unchanged when the updater is a no-op. */
function commit(label, updater) {
  const current = get(files)
  const next = updater(current)
  if (!next || next === current) return current
  const stepLabel = typeof label === 'function' ? label(current, next) : label
  history.push(stepLabel, snapshotFiles(current))
  files.update(() => next)
  rememberSavedRevisions(next)
  return next
}

/** Restore a history snapshot, then keep selection and the active file valid. */
function applyHistorySnapshot(snapshot) {
  pendingClose.set(null)
  pendingDrop.set(null)
  const currentById = new Map(get(files).map((file) => [file.id, file]))
  const nextFiles = snapshot.map((entry) => ({
    id: entry.id,
    name: entry.name,
    size: entry.size,
    contacts: entry.contacts,
    warnings: entry.warnings,
    versionsSeen: entry.versionsSeen,
    check: entry.check,
    revision: entry.revision,
    savedRevision: currentById.has(entry.id)
      ? currentById.get(entry.id).savedRevision
      : savedRevisionByFileId.has(entry.id)
        ? savedRevisionByFileId.get(entry.id)
        : entry.savedRevision,
    unverifiedExportRevision: currentById.has(entry.id)
      ? currentById.get(entry.id).unverifiedExportRevision ?? null
      : entry.unverifiedExportRevision ?? null,
  }))

  files.update(() => nextFiles)
  rememberSavedRevisions(nextFiles)

  const nextById = new Map(nextFiles.map((file) => [file.id, file]))
  activeFileId.update((current) =>
    current && nextById.has(current) ? current : (nextFiles[0]?.id ?? null)
  )

  selection.update((current) => {
    let changed = false
    const next = new Map()
    const validIdsByFile = new Map()
    for (const [fileId, ids] of current) {
      const file = nextById.get(fileId)
      if (!file) {
        changed = true
        continue
      }
      let validIds = validIdsByFile.get(fileId)
      if (!validIds) {
        validIds = new Set(file.contacts.map((contact) => contact.id))
        validIdsByFile.set(fileId, validIds)
      }
      const filtered = new Set()
      for (const id of ids) if (validIds.has(id)) filtered.add(id)
      if (filtered.size !== ids.size) changed = true
      next.set(fileId, filtered)
    }
    return changed ? next : current
  })
}

export function undo() {
  const step = history.undo(snapshotFiles(get(files)))
  if (!step) return null
  applyHistorySnapshot(step.snapshot)
  return { label: step.label }
}

export function redo() {
  const step = history.redo(snapshotFiles(get(files)))
  if (!step) return null
  applyHistorySnapshot(step.snapshot)
  return { label: step.label }
}

export const files = writable([]) // [{ id, name, size, contacts, warnings, versionsSeen, revision, savedRevision }]
export const activeFileId = writable(null)

export const activeFile = derived([files, activeFileId], ([$files, $activeFileId]) =>
  $files.find((f) => f.id === $activeFileId) ?? null
)

/** A file is dirty when an in-memory change was never exported. The original
 * file on disk is never modified, so "saved" means "an export was started". */
export function isDirty(file) {
  return !file || file.revision !== file.savedRevision
}

export function isExportUnverified(file) {
  return file?.unverifiedExportRevision != null && file.unverifiedExportRevision === file.revision
}

/** Ids of every open file that would lose changes if the tab closed. */
export const dirtyFiles = derived(files, ($files) =>
  new Set(
    $files
      .filter((f) => isDirty(f) || isExportUnverified(f))
      .map((f) => f.id)
  )
)

/** Pure decision for the beforeunload handler: only block when something is dirty. */
export function shouldWarnBeforeUnload(dirtyIds) {
  return !!dirtyIds && dirtyIds.size > 0
}

function readAsBytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

/** Bound outstanding reads and retain the order in which the files were picked. */
export async function loadFiles(fileList, inspect = inspectVcardBytes, onError = () => {}) {
  const incoming = Array.from(fileList)
  const parsed = []
  for (let start = 0; start < incoming.length; start += 2) {
    const batch = await Promise.all(incoming.slice(start, start + 2).map(async (file) => {
      if (file.size > MAX_VCARD_FILE_CHARS) {
        onError(`${file.name}: file exceeds the 20 MiB import limit.`)
        return null
      }
      try {
        const bytes = await readAsBytes(file)
        const result = await inspect(bytes)
        return { name: file.name, size: file.size, ...result }
      } catch {
        onError(`${file.name}: could not read the file.`)
        return null
      }
    }))
    parsed.push(...batch.filter(Boolean))
  }

  const loaded = parsed.map((entry) => {
    const revision = newRevision()
    return {
      id: `f-${nextFileId++}`,
      ...entry,
      revision,
      savedRevision: revision,
    }
  })

  if (loaded.length === 0) return loaded
  commit(
    () => `Open ${loaded.length} file${loaded.length === 1 ? '' : 's'}`,
    (current) => [...current, ...loaded]
  )
  activeFileId.update((current) => current ?? loaded[0].id)
  return loaded
}

/** Create a new, empty open file — the starting point for building a vCard
 * from scratch by dragging contacts in from other open files. Auto-named to
 * avoid colliding with an already-open file; switches to it immediately. */
export function createNewFile() {
  const existingNames = new Set(get(files).map((f) => f.name))
  let name = 'untitled.vcf'
  let n = 2
  while (existingNames.has(name)) {
    name = `untitled-${n}.vcf`
    n++
  }

  const revision = newRevision()
  const file = {
    id: `f-${nextFileId++}`,
    name,
    size: 0,
    contacts: [],
    warnings: [],
    versionsSeen: [],
    revision,
    savedRevision: revision,
  }
  commit(`New file ${file.name}`, (current) => [...current, file])
  setActiveFile(file.id)
  return file.id
}

export function closeFile(id) {
  const file = get(files).find((f) => f.id === id)
  if (!file) return
  commit(`Close ${file.name}`, (current) => {
    const remaining = current.filter((f) => f.id !== id)
    return remaining.length === current.length ? current : remaining
  })
  savedRevisionByFileId.delete(id)
  activeFileId.update((current) => (current === id ? (get(files)[0]?.id ?? null) : current))
  selection.update((current) => {
    if (!current.has(id)) return current
    const next = new Map(current)
    next.delete(id)
    return next
  })
}

export function setActiveFile(id) {
  activeFileId.set(id)
}

/** The current in-memory state is now on its way to disk. The browser cannot
 * confirm that a download finished, so this records "export was started". */
export function markExported(fileId, revision) {
  files.update((current) =>
    current.map((f) => {
      if (f.id !== fileId || (revision != null && f.revision !== revision)) return f
      if (!isDirty(f) && isExportUnverified(f)) return f
      savedRevisionByFileId.set(fileId, f.revision)
      return { ...f, savedRevision: f.revision, unverifiedExportRevision: f.revision }
    })
  )
}

/** The user confirmed the exported file exists, so the unload warning can stop. */
export function confirmExported(fileId) {
  files.update((current) =>
    current.map((f) =>
      f.id === fileId && f.unverifiedExportRevision != null
        ? { ...f, unverifiedExportRevision: null }
        : f
    )
  )
}

/** Set when the user tries to close a dirty file and the "unsaved changes"
 * dialog is showing. Null when there's nothing pending. */
export const pendingClose = writable(null)

/** Close a file, or ask first if it has unsaved changes. */
export function requestCloseFile(fileId) {
  const file = get(files).find((f) => f.id === fileId)
  if (!file) return
  if (isDirty(file) || isExportUnverified(file)) pendingClose.set({ fileId: file.id, fileName: file.name })
  else closeFile(fileId)
}

export function cancelClose() {
  pendingClose.set(null)
}

/** Dismiss the dialog and close the file, exported or not. */
export function confirmClose() {
  const pending = get(pendingClose)
  pendingClose.set(null)
  if (pending) closeFile(pending.fileId)
}

/** Structural equality without allocating a serialized copy. */
function sameValue(a, b) {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    if (aKeys.length !== bKeys.length) return false
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false
      if (!sameValue(a[key], b[key])) return false
    }
    return true
  }
  return false
}

/** `raw` is the untouched original-source snapshot, so a difference there is
 * not an edit. Everything else is compared field by field. */
function sameContact(a, b) {
  if (!a || !b) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    if (key === 'raw') continue
    if (!sameValue(a[key], b[key])) return false
  }
  return true
}

/** Replace one contact in place after an inline edit. The caller (the
 * editor) supplies the whole updated contact object, so every field —
 * including ones the edit form didn't touch, like custom X- fields — comes
 * along automatically rather than needing to be re-listed here. */
export function updateContact(fileId, contactId, updatedContact) {
  if (!fileId || !contactId || !updatedContact) return false
  let changed = false
  commit('Edit contact', (current) => {
    const file = current.find((f) => f.id === fileId)
    if (!file) return current
    const original = file.contacts.find((c) => c.id === contactId)
    if (!original) return current
    // Saving without changing a value must not create an undo step.
    if (sameContact(original, updatedContact)) return current
    const storedContact = { ...structuredClone({ ...updatedContact, raw: undefined }), raw: original.raw }
    if (storedContact.nRawLine) {
      storedContact.nRawLine = editStructuredLine(storedContact.nRawLine, original.n, storedContact.n,
        ['family', 'given', 'additional', 'prefix', 'suffix'])
    }
    if (original.org !== storedContact.org) delete storedContact.orgRawLine
    if (original.nickname !== storedContact.nickname) delete storedContact.nicknameRawLine
    for (const address of storedContact.adr ?? []) {
      const previous = original.adr?.find((entry) => entry.id === address.id)
      if (address.rawLine && previous) {
        address.rawLine = editStructuredLine(address.rawLine, previous, address,
          ['poBox', 'ext', 'street', 'city', 'region', 'postalCode', 'country'])
      }
    }
    changed = true
    return current.map((f) =>
      f.id === fileId
        ? {
            ...f,
            contacts: f.contacts.map((c) => (c.id === contactId ? storedContact : c)),
            revision: newRevision(),
          }
        : f
    )
  })
  return changed
}

/** Number of contacts in a file with no UID line. */
export function countMissingUid(file) {
  return file?.contacts?.filter((c) => !hasUid(c)).length ?? 0
}

/** Add a unique UID line to every contact in a file that has none, in one
 * atomic update. Contacts that already have a UID are left untouched; this
 * does not set the "edited" flag or rewrite the original raw snapshot.
 * Returns the number of contacts fixed. */
export function addMissingUids(fileId) {
  let fixed = 0
  commit(
    () => `Add missing UIDs to ${fixed} contact${fixed === 1 ? '' : 's'}`,
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const contacts = file.contacts.map((c) => {
        if (hasUid(c)) return c
        fixed++
        return { ...c, unknownLines: [...(c.unknownLines ?? []), `UID:${newId('uid')}`] }
      })
      if (fixed === 0) return current
      return current.map((f) => (f.id === fileId ? { ...f, contacts, revision: newRevision() } : f))
    }
  )
  return fixed
}

/** Deep-clone a contact, giving it fresh ids at every level so merging two
 * copies cannot put two rows with the same sub-item id into one contact. */
function cloneContact(contact) {
  const copy = JSON.parse(JSON.stringify(contact))
  copy.id = newId('c')
  for (const field of ['tel', 'email', 'url', 'adr', 'custom']) {
    if (Array.isArray(copy[field])) {
      copy[field] = copy[field].map((item) => ({ ...item, id: newId(field) }))
    }
  }
  return copy
}

function uniqueFileName(name) {
  const existing = new Set(get(files).map((f) => f.name))
  if (!existing.has(name)) return name
  const base = name.replace(/\.vcf$/i, '')
  let n = 2
  let candidate = `${base} ${n}.vcf`
  while (existing.has(candidate)) {
    n++
    candidate = `${base} ${n}.vcf`
  }
  return candidate
}

/** Create a new open file from a list of contacts, cloning each one so the
 * new file is independent of the source (fresh contact ids). Used by the
 * compare feature to produce a cleaned copy without touching the original. */
export function createFileFromContacts(name, contacts) {
  const file = {
    id: `f-${nextFileId++}`,
    name: uniqueFileName(name || 'untitled.vcf'),
    size: 0,
    contacts: contacts.map(cloneContact),
    warnings: [],
    versionsSeen: [...new Set(contacts.map((c) => c.sourceVersion).filter((v) => v && v !== 'unknown'))],
    revision: newRevision(),
    // Never exported: this content only exists in memory (e.g. a Compare
    // cleanup result), so it starts dirty.
    savedRevision: null,
  }
  commit(`Create ${file.name}`, (current) => [...current, file])
  setActiveFile(file.id)
  return file
}

function sameFileResult() {
  const result = []
  result.sameFile = true
  return result
}

/**
 * Copy any number of contacts from one open file into another, in one
 * atomic store update. Returns the new contacts' ids (in the same order as
 * contactIds), skipping any id that wasn't found.
 */
export function batchCopyToFile(sourceFileId, contactIds, targetFileId) {
  if (!sourceFileId || !targetFileId || contactIds.length === 0) return []
  if (sourceFileId === targetFileId) return sameFileResult()

  const sourceFile = get(files).find((f) => f.id === sourceFileId)
  const idSet = new Set(contactIds)
  const toCopy = sourceFile?.contacts.filter((c) => idSet.has(c.id)) ?? []
  if (toCopy.length === 0) return []

  const targetFile = get(files).find((f) => f.id === targetFileId)
  if (!targetFile) return []

  const copies = toCopy.map(cloneContact)
  commit(
    () => `Copy ${copies.length} contact${copies.length === 1 ? '' : 's'} to ${targetFile.name}`,
    (current) =>
      current.map((f) =>
        f.id === targetFileId ? { ...f, contacts: [...f.contacts, ...copies], revision: newRevision() } : f
      )
  )
  return copies.map((c) => c.id)
}

/**
 * Move any number of contacts from one open file to another in one atomic
 * update — same contacts, same ids, no duplicates left behind. Returns the
 * ids that were actually found and moved.
 */
export function batchMoveToFile(sourceFileId, contactIds, targetFileId) {
  if (!sourceFileId || !targetFileId || contactIds.length === 0) return []
  if (sourceFileId === targetFileId) return sameFileResult()

  const sourceFile = get(files).find((f) => f.id === sourceFileId)
  const targetFile = get(files).find((f) => f.id === targetFileId)
  if (!sourceFile || !targetFile) return []
  const idSet = new Set(contactIds)
  const targetIds = new Set(targetFile.contacts.map((c) => c.id))
  const toMove = sourceFile.contacts.filter((c) => idSet.has(c.id) && !targetIds.has(c.id))
  if (toMove.length === 0) return []
  const movedIds = new Set(toMove.map((c) => c.id))

  commit(
    () => `Move ${toMove.length} contact${toMove.length === 1 ? '' : 's'} to ${targetFile.name}`,
    (current) =>
      current.map((f) => {
        if (f.id === sourceFileId)
          return { ...f, contacts: f.contacts.filter((c) => !movedIds.has(c.id)), revision: newRevision() }
        if (f.id === targetFileId) return { ...f, contacts: [...f.contacts, ...toMove], revision: newRevision() }
        return f
      })
  )
  removeIdsFromSelection(sourceFileId, movedIds)
  return [...movedIds]
}

/** Remove any number of contacts from one file in one atomic update. */
export function batchRemove(fileId, contactIds) {
  const idSet = new Set(contactIds ?? [])
  if (!fileId || idSet.size === 0) return
  let removed = 0
  commit(
    () => `Remove ${removed} contact${removed === 1 ? '' : 's'}`,
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const contacts = file.contacts.filter((c) => !idSet.has(c.id))
      removed = file.contacts.length - contacts.length
      if (removed === 0) return current
      return current.map((f) => (f.id === fileId ? { ...f, contacts, revision: newRevision() } : f))
    }
  )
}

/** Set one single-value field (fn/org/title/note) to the same value across
 * every listed contact in one file, in one atomic update. Every other field
 * on each contact — including custom X- fields — is left exactly as-is. */
export function batchSetField(fileId, contactIds, fieldKey, value) {
  const idSet = new Set(contactIds ?? [])
  if (!fileId || idSet.size === 0) return
  let changed = 0
  commit(
    () =>
      `Set ${FIELD_LABELS[fieldKey] ?? fieldKey} on ${changed} contact${changed === 1 ? '' : 's'}`,
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const selected = file.contacts.filter((c) => idSet.has(c.id))
      const needsChange = selected.some((c) => c[fieldKey] !== value || !c.edited)
      if (!needsChange) return current
      changed = selected.length
      return current.map((f) =>
        f.id === fileId
          ? {
              ...f,
              contacts: f.contacts.map((c) =>
                idSet.has(c.id)
                  ? { ...c, [fieldKey]: value, ...(fieldKey === 'org' && c.org !== value ? { orgRawLine: '' } : {}), edited: true }
                  : c
              ),
              revision: newRevision(),
            }
          : f
      )
    }
  )
}

/** Apply one group operation (add / remove / replace) to every listed
 * contact in one file, in one atomic update. Contacts whose resulting group
 * set is unchanged are left as the exact same object — no edited badge and no
 * rewritten CATEGORIES line. Changed contacts get `edited: true`; every other
 * field, including the original raw snapshot, is preserved.
 * Returns the number of contacts that changed. */
export function setGroupsForSelected(fileId, contactIds, mode, names, label) {
  const idSet = new Set(contactIds ?? [])
  if (!fileId || idSet.size === 0) return 0

  let changed = 0
  commit(
    () => {
      if (label) return label
      const count = `${changed} contact${changed === 1 ? '' : 's'}`
      if (mode === 'remove') return `Remove group from ${count}`
      if (mode === 'replace') return `Replace groups on ${count}`
      return `Add group to ${count}`
    },
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const contacts = file.contacts.map((c) => {
        if (!idSet.has(c.id)) return c
        const before = getCategories(c)
        const after = combineCategories(before, mode, names)
        if (categoriesEqual(before, after)) return c
        changed++
        return { ...setCategories(c, after), edited: true }
      })
      if (changed === 0) return current
      return current.map((f) => (f.id === fileId ? { ...f, contacts, revision: newRevision() } : f))
    }
  )
  return changed
}

/** Add one group to every contact in a file that has no groups. */
export function addGroupToUngrouped(fileId, groupName) {
  const file = get(files).find((f) => f.id === fileId)
  if (!file) return 0
  const ids = file.contacts.filter((c) => getCategories(c).length === 0).map((c) => c.id)
  if (ids.length === 0) return 0
  return setGroupsForSelected(
    fileId,
    ids,
    'add',
    [groupName],
    `Add group to ${ids.length} ungrouped contact${ids.length === 1 ? '' : 's'}`
  )
}

/** Remove photos and/or birthdays from the listed contacts in one atomic
 * update. Only contacts that actually had one of the selected lines are
 * replaced (and marked edited); every other contact keeps its object. */
export function removeMediaFields(fileId, contactIds, options) {
  const photos = options?.photos === true
  const birthdays = options?.birthdays === true
  const idSet = new Set(Array.isArray(contactIds) ? contactIds : [])
  if (!fileId || idSet.size === 0 || (!photos && !birthdays)) return 0

  let changed = 0
  commit(
    () => {
      const fields = photos && birthdays ? 'photos and birthdays' : photos ? 'photos' : 'birthdays'
      return `Remove ${fields} from ${changed} contact${changed === 1 ? '' : 's'}`
    },
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const contacts = file.contacts.map((contact) => {
        if (!idSet.has(contact.id)) return contact
        let next = contact
        if (photos) next = removePhoto(next)
        if (birthdays) next = removeBirthday(next)
        if (next === contact) return contact
        changed++
        return { ...next, edited: true }
      })
      if (changed === 0) return current
      return current.map((f) => (f.id === fileId ? { ...f, contacts, revision: newRevision() } : f))
    }
  )
  return changed
}

/** Remove ticked vendor fields and/or group prefixes that become unused, in
 * one atomic files.update. Only contacts that actually change are replaced
 * (and marked edited); their original raw snapshot is preserved. */
export function removeVendorFieldsForContacts(fileId, contactIds, selection, removePrefixes) {
  const selected = selection instanceof Set ? new Set(selection) : new Set(Array.isArray(selection) ? selection : [])
  const scope = contactIds == null ? null : new Set(Array.isArray(contactIds) ? contactIds : [])
  const withPrefixes = removePrefixes === true
  if (!fileId || (selected.size === 0 && !withPrefixes)) return 0
  if (scope && scope.size === 0) return 0

  let changed = 0
  commit(
    () => {
      const fields = selected.size > 0 ? 'vendor fields' : 'group prefixes'
      return `Remove ${fields} from ${changed} contact${changed === 1 ? '' : 's'}`
    },
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const contacts = file.contacts.map((contact) => {
        if (scope && !scope.has(contact.id)) return contact
        let next = contact
        if (selected.size > 0) next = removeVendorFields([next], selected)[0]
        if (withPrefixes) next = removeUnusedGroupPrefixes([next])[0]
        if (next === contact) return contact
        changed++
        return { ...next, edited: true }
      })
      if (changed === 0) return current
      return current.map((f) => (f.id === fileId ? { ...f, contacts, revision: newRevision() } : f))
    }
  )
  return changed
}

/** Convert vendor fields to standard fields in one atomic files.update. Only
 * contacts that actually change are replaced (and marked edited); their
 * original raw snapshot is preserved. Returns per-rule counts plus the total
 * and the number of changed contacts. */
export function convertVendorFieldsForContacts(fileId, contactIds, ruleIds, removeOriginals) {
  const zero = { labels: 0, 'birthday-year': 0, anniversary: 0, total: 0, contacts: 0 }
  const rules = Array.isArray(ruleIds) ? [...new Set(ruleIds)] : []
  const scope = contactIds == null ? null : new Set(Array.isArray(contactIds) ? contactIds : [])
  if (!fileId || rules.length === 0) return zero
  if (scope && scope.size === 0) return zero

  let counts = zero
  commit(
    () => `Convert vendor fields in ${counts.contacts} contact${counts.contacts === 1 ? '' : 's'}`,
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const targets = scope ? file.contacts.filter((contact) => scope.has(contact.id)) : file.contacts
      const result = convertVendorFields(targets, rules, { removeOriginals: removeOriginals === true })
      counts = {
        ...result.counts,
        total: result.total,
        contacts: result.changedContacts.length,
      }
      if (result.changedContacts.length === 0) return current

      const changed = new Set(result.changedContacts)
      const byId = new Map(result.contacts.map((contact) => [contact.id, contact]))
      return current.map((f) =>
        f.id === fileId
          ? {
              ...f,
              contacts: f.contacts.map((contact) => {
                if (!changed.has(contact.id)) return contact
                const next = byId.get(contact.id)
                return next ? { ...next, edited: true } : contact
              }),
              revision: newRevision(),
            }
          : f
      )
    }
  )
  return counts
}

/** Normalize phone values in one atomic files.update. Only phone values and
 * the contacts that actually change are replaced (changed contacts get
 * `edited: true`); phone ids, type labels, order, and the raw snapshot are
 * preserved. Returns per-number counts plus the number of changed contacts. */
export function normalizePhonesForContacts(fileId, contactIds, options) {
  const zero = { changed: 0, unchanged: 0, skipped: 0, contacts: 0 }
  const scope = contactIds == null ? null : new Set(Array.isArray(contactIds) ? contactIds : [])
  if (!fileId || (scope && scope.size === 0)) return zero

  const settings = {
    cleanSeparators: options?.cleanSeparators === true,
    toInternational: options?.toInternational === true,
    defaultIso: typeof options?.defaultIso === 'string' ? options.defaultIso : '',
  }
  if (!settings.cleanSeparators && !settings.toInternational) return zero

  let counts = zero
  commit(
    () => `Normalize phone numbers in ${counts.contacts} contact${counts.contacts === 1 ? '' : 's'}`,
    (current) => {
      const file = current.find((f) => f.id === fileId)
      if (!file) return current
      const targets = scope ? file.contacts.filter((c) => scope.has(c.id)) : file.contacts
      const plan = buildPhonePlan(targets, settings)
      counts = plan.counts
      if (plan.replacements.size === 0) return current
      return current.map((f) =>
        f.id === fileId
          ? {
              ...f,
              contacts: f.contacts.map((contact) => {
                const tel = plan.replacements.get(contact.id)
                return tel ? { ...contact, tel, edited: true } : contact
              }),
              revision: newRevision(),
            }
          : f
      )
    }
  )
  return counts
}

/** Drop ids from one file's selection, keeping every other selection entry. */
function removeIdsFromSelection(fileId, ids) {
  if (!fileId || !ids || ids.size === 0) return
  selection.update((current) => {
    if (!current.has(fileId)) return current
    const next = new Map(current)
    const set = new Set(next.get(fileId) ?? [])
    for (const id of ids) set.delete(id)
    next.set(fileId, set)
    return next
  })
}

/**
 * Replace one contact with an already-built merged contact and remove the
 * other copies, in one atomic files.update. The merged contact always keeps
 * the primary's id, gets the edited badge, and keeps the primary's original
 * raw snapshot when the caller did not supply one. Removed ids are also
 * dropped from the file's selection.
 *
 * Returns the number of contacts actually removed.
 */
export function mergeContacts(fileId, primaryId, mergedContact, removedIds) {
  if (!fileId || !primaryId || !mergedContact) return 0

  const removeSet = new Set(
    (Array.isArray(removedIds) ? removedIds : []).filter((id) => id && id !== primaryId)
  )
  const file = get(files).find((f) => f.id === fileId)
  const original = file?.contacts.find((c) => c.id === primaryId)
  if (!file || !original) return 0

  let removed = 0
  commit(
    () => `Merge ${removed + 1} contact${removed === 0 ? '' : 's'}`,
    (current) => {
      const target = current.find((f) => f.id === fileId)
      if (!target) return current
      let foundPrimary = false
      const contacts = []
      for (const contact of target.contacts) {
        if (removeSet.has(contact.id)) {
          removed++
          continue
        }
        if (contact.id === primaryId) {
          foundPrimary = true
          contacts.push({
            ...mergedContact,
            id: primaryId,
            edited: true,
            raw: mergedContact.raw ?? original.raw,
          })
        } else {
          contacts.push(contact)
        }
      }
      if (!foundPrimary) {
        removed = 0
        return current
      }
      return current.map((f) =>
        f.id === fileId ? { ...f, contacts, revision: newRevision() } : f
      )
    }
  )

  if (removed > 0) removeIdsFromSelection(fileId, removeSet)
  return removed
}

/**
 * Delete duplicate copies while keeping one contact untouched. One atomic
 * files.update; the kept contact is not marked edited. Removed ids are also
 * dropped from the file's selection.
 *
 * Returns the number of contacts actually removed.
 */
export function removeDuplicateCopies(fileId, keepId, removeIds) {
  if (!fileId || !keepId) return 0

  const removeSet = new Set(
    (Array.isArray(removeIds) ? removeIds : []).filter((id) => id && id !== keepId)
  )
  if (removeSet.size === 0) return 0

  const file = get(files).find((f) => f.id === fileId)
  if (!file || !file.contacts.some((c) => c.id === keepId)) return 0

  let removed = 0
  commit(
    () => `Delete ${removed} duplicate ${removed === 1 ? 'copy' : 'copies'}`,
    (current) => {
      const target = current.find((f) => f.id === fileId)
      if (!target) return current
      const contacts = target.contacts.filter((contact) => {
        if (removeSet.has(contact.id)) {
          removed++
          return false
        }
        return true
      })
      if (removed === 0) return current
      return current.map((f) =>
        f.id === fileId ? { ...f, contacts, revision: newRevision() } : f
      )
    }
  )

  if (removed > 0) removeIdsFromSelection(fileId, removeSet)
  return removed
}

/**
 * Apply several independent duplicate-group merges in one atomic
 * files.update (used by the bulk "merge all identical" button). Each plan is
 * { primaryId, mergedContact, removedIds }. Returns the number of contacts
 * actually removed.
 */
export function mergeDuplicateGroups(fileId, merges) {
  if (!fileId || !Array.isArray(merges) || merges.length === 0) return 0

  const plans = new Map()
  for (const merge of merges) {
    if (!merge || !merge.primaryId || !merge.mergedContact) continue
    if (!plans.has(merge.primaryId)) plans.set(merge.primaryId, merge)
  }
  if (plans.size === 0) return 0

  const file = get(files).find((f) => f.id === fileId)
  if (!file) return 0

  const existingIds = new Set(file.contacts.map((contact) => contact.id))
  for (const primaryId of [...plans.keys()]) {
    if (!existingIds.has(primaryId)) plans.delete(primaryId)
  }
  const contactsById = new Map(file.contacts.map((contact) => [contact.id, contact]))
  for (const [primaryId, merge] of [...plans]) {
    const primary = contactsById.get(primaryId)
    const removed = (Array.isArray(merge.removedIds) ? merge.removedIds : [])
      .map((id) => contactsById.get(id))
      .filter(Boolean)
    if (removed.some((contact) => !isIdentical(primary, contact))) plans.delete(primaryId)
  }
  if (plans.size === 0) return 0

  const removeSet = new Set()
  for (const merge of plans.values()) {
    for (const id of Array.isArray(merge.removedIds) ? merge.removedIds : []) {
      if (id && id !== merge.primaryId && existingIds.has(id)) removeSet.add(id)
    }
  }
  for (const primaryId of plans.keys()) removeSet.delete(primaryId)
  if (removeSet.size === 0 && plans.size === 0) return 0

  let removed = 0
  commit(
    () => `Merge ${plans.size} duplicate group${plans.size === 1 ? '' : 's'}`,
    (current) => {
      const target = current.find((f) => f.id === fileId)
      if (!target) return current
      const contacts = []
      for (const contact of target.contacts) {
        if (removeSet.has(contact.id)) {
          removed++
          continue
        }
        const plan = plans.get(contact.id)
        if (plan) {
          contacts.push({
            ...plan.mergedContact,
            id: contact.id,
            edited: true,
            raw: plan.mergedContact.raw ?? contact.raw,
          })
        } else {
          contacts.push(contact)
        }
      }
      return current.map((f) =>
        f.id === fileId ? { ...f, contacts, revision: newRevision() } : f
      )
    }
  )

  if (removed > 0) removeIdsFromSelection(fileId, removeSet)
  return removed
}

/** fileId -> Set<contactId>. Per-file so selecting in one file's panel
 * doesn't affect another's, including in side-by-side layout. */
export const selection = writable(new Map())

function updateSelectionSet(fileId, updater) {
  selection.update((current) => {
    const next = new Map(current)
    next.set(fileId, updater(new Set(next.get(fileId) ?? [])))
    return next
  })
}

export function toggleSelect(fileId, contactId) {
  updateSelectionSet(fileId, (set) => {
    set.has(contactId) ? set.delete(contactId) : set.add(contactId)
    return set
  })
}

/** Add or remove many ids from a file's selection at once — used by the
 * "select all visible" checkbox, which should only affect what's currently
 * shown under the active filter, not wipe out a selection made before
 * filtering (hence add/remove rather than replacing the whole set). */
export function setManySelected(fileId, contactIds, isSelected) {
  updateSelectionSet(fileId, (set) => {
    for (const id of contactIds) {
      isSelected ? set.add(id) : set.delete(id)
    }
    return set
  })
}

export function clearSelection(fileId) {
  updateSelectionSet(fileId, () => new Set())
}

/** Set when settings.dragAction === 'ask' and a drop is awaiting the user's
 * choice of Copy or Move. Null when there's nothing pending. A DropConfirm
 * component (mounted once, at the app root) reads this to render the
 * confirmation and calls resolveDrop() with the user's choice. Handles both
 * a single contact and a bulk-selected drag with the same shape. */
export const pendingDrop = writable(null)

export function requestDrop(sourceFileId, contactIds, targetFileId) {
  const ids = Array.isArray(contactIds) ? contactIds : [contactIds]
  if (!sourceFileId || !targetFileId || sourceFileId === targetFileId || ids.length === 0) return

  const all = get(files)
  const sourceFile = all.find((f) => f.id === sourceFileId)
  const targetFile = all.find((f) => f.id === targetFileId)
  if (!sourceFile || !targetFile) return
  const idSet = new Set(ids)
  const found = sourceFile.contacts.filter((c) => idSet.has(c.id))
  if (found.length === 0) return

  pendingDrop.set({
    sourceFileId,
    contactIds: found.map((c) => c.id),
    targetFileId,
    contactLabel: found.length === 1 ? found[0].fn : `${found.length} contacts`,
    sourceFileName: sourceFile.name,
    targetFileName: targetFile.name,
  })
}

/** action is 'copy', 'move', or null/undefined to cancel. */
export function resolveDrop(action) {
  const drop = get(pendingDrop)
  pendingDrop.set(null)
  if (!drop) return
  let applied = []
  if (action === 'copy') applied = batchCopyToFile(drop.sourceFileId, drop.contactIds, drop.targetFileId)
  else if (action === 'move') applied = batchMoveToFile(drop.sourceFileId, drop.contactIds, drop.targetFileId)
  if (applied.length > 0) clearSelection(drop.sourceFileId)
}
