// export-file.js — the one place an open file is exported, shared by the
// panel's Export button and the close-with-unsaved-changes dialog so the two
// can never drift. This is the only DOM-touching export entry point; the
// serializer itself stays in vcard-writer.js.

import { markExported } from './file-state.js'
import { serializeVCardFile } from './vcard-writer.js'
import { downloadTextFile } from './download.js'
import { buildSelectedExport } from './export-selected.js'

/** Start a download of the file's current contacts and mark it as saved.
 * Returns false when there is no file to export. */
export function exportOpenFile(file) {
  if (!file || !Array.isArray(file.contacts)) return false
  downloadTextFile(file.name, serializeVCardFile(file.contacts))
  markExported(file.id)
  return true
}

/** Start a download of only the selected contacts, in file order. This is a
 * partial copy, not a save of the open file: it never marks the file clean,
 * never records an undo step, and never clears the selection. */
export function exportSelectedContacts(file, selectedIds) {
  const plan = buildSelectedExport(file, selectedIds)
  if (!plan.canExport) return false
  downloadTextFile(plan.fileName, serializeVCardFile(plan.contacts))
  return true
}
