// export-file.js — the one place an open file is exported, shared by the
// panel's Export buttons and the close-with-unsaved-changes dialog so the two
// can never drift. This is the only DOM-touching export entry point; the
// serializer stays in vcard-writer.js and the comparison stays pure in
// export-check.js.

import { markExported } from './file-state.js'
import { serializeVCardFile } from './vcard-writer.js'
import { downloadTextFile } from './download.js'
import { buildSelectedExport } from './export-selected.js'
import { checkExportedContacts } from './export-check.js'

function targetVersion(version) {
  return version === '4.0' ? '4.0' : '3.0'
}

function planFor(fileName, contacts, version, extra) {
  const text = serializeVCardFile(contacts, version)
  return {
    fileName,
    text,
    version,
    check: checkExportedContacts(contacts, text, version),
    ...extra,
  }
}

/** Build the full-file export plan without touching the DOM or the store. */
export function buildFileExportPlan(file, version = '3.0') {
  if (!file || !Array.isArray(file.contacts)) return null
  const target = targetVersion(version)
  return planFor(file.name, file.contacts, target, { fileId: file.id, revision: file.revision, markSaved: true })
}

/** Build the selected-contact export plan without touching the DOM or store. */
export function buildSelectedExportPlan(file, selectedIds, version = '3.0') {
  const plan = buildSelectedExport(file, selectedIds)
  if (!plan.canExport) return null
  const target = targetVersion(version)
  return planFor(plan.fileName, plan.contacts, target, { fileId: null, markSaved: false })
}

/** Start the download for a prepared plan. A full export marks the file saved
 * only at the moment the download starts; a selected export never does. */
export function downloadExportPlan(plan) {
  if (!plan) return false
  downloadTextFile(plan.fileName, plan.text)
  if (plan.markSaved && plan.fileId) markExported(plan.fileId, plan.revision)
  return true
}

/** Start a download of the file's current contacts and mark it as saved.
 * With `options.onDifferences`, a failed export check pauses the download and
 * hands the plan to the caller, which can call downloadExportPlan() after the
 * user confirms. Returns false when there is no file or the check paused it. */
export function exportOpenFile(file, version = '3.0', options = {}) {
  const plan = buildFileExportPlan(file, version)
  if (!plan) return false
  if (!plan.check.ok) {
    if (typeof options.onDifferences === 'function') options.onDifferences(plan)
    return false
  }
  return downloadExportPlan(plan)
}

/** Start a download of only the selected contacts, in file order. This is a
 * partial copy, not a save of the open file: it never marks the file clean,
 * never records an undo step, and never clears the selection. */
export function exportSelectedContacts(file, selectedIds, version = '3.0', options = {}) {
  const plan = buildSelectedExportPlan(file, selectedIds, version)
  if (!plan) return false
  if (!plan.check.ok) {
    if (typeof options.onDifferences === 'function') options.onDifferences(plan)
    return false
  }
  return downloadExportPlan(plan)
}
