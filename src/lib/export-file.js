// export-file.js — the one place an open file is exported, shared by the
// panel's Export button and the close-with-unsaved-changes dialog so the two
// can never drift. This is the only DOM-touching export entry point; the
// serializer itself stays in vcard-writer.js.

import { markExported } from './file-state.js'
import { serializeVCardFile } from './vcard-writer.js'
import { downloadTextFile } from './download.js'

/** Start a download of the file's current contacts and mark it as saved.
 * Returns false when there is no file to export. */
export function exportOpenFile(file) {
  if (!file || !Array.isArray(file.contacts)) return false
  downloadTextFile(file.name, serializeVCardFile(file.contacts))
  markExported(file.id)
  return true
}
