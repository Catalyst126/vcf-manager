// export-selected.js — pure helpers for exporting only the selected contacts.
// The subset always follows the file's contact order, never the order in which
// the checkboxes were ticked, and the download name is safe for Windows.
// No store, DOM or vCard-syntax code lives here.

const MAX_FILE_NAME_LENGTH = 120
const WINDOWS_FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const TRAILING_DOTS_OR_SPACES = /[. ]+$/

function text(value) {
  try {
    return String(value ?? '')
  } catch {
    return ''
  }
}

/** Selected contacts in the file's own order. Unknown or stale ids are ignored. */
export function getSelectedContacts(contacts, selectedIds) {
  if (!Array.isArray(contacts) || contacts.length === 0) return []

  let ids
  if (selectedIds instanceof Set) ids = selectedIds
  else if (Array.isArray(selectedIds)) ids = new Set(selectedIds)
  else return []

  if (ids.size === 0) return []
  return contacts.filter((contact) => contact && ids.has(contact.id))
}

/** Build a safe download name: "<base> (selected N).vcf". */
export function selectedExportFileName(fileName, count) {
  const n = Number.isFinite(count)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(count)))
    : 0
  const suffix = ` (selected ${n}).vcf`

  let base = text(fileName)
    .replace(/\.vcf$/i, '')
    .replace(WINDOWS_FORBIDDEN, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(TRAILING_DOTS_OR_SPACES, '')

  if (!base) base = 'contacts'
  // Windows treats the part before the first dot as the device name, so
  // CON.txt is just as reserved as CON.
  if (WINDOWS_RESERVED.test(base.split('.')[0].trim())) base = `_${base}`

  // Keep the count suffix intact and the whole name under the limit.
  const maxBaseLength = Math.max(1, MAX_FILE_NAME_LENGTH - suffix.length)
  if (base.length > maxBaseLength) {
    base = base.slice(0, maxBaseLength).replace(TRAILING_DOTS_OR_SPACES, '')
  }
  if (!base) base = 'contacts'

  return `${base}${suffix}`
}

/** One plan shared by the button label, the filename and the export action. */
export function buildSelectedExport(file, selectedIds) {
  const contacts = getSelectedContacts(file?.contacts, selectedIds)
  const count = contacts.length
  return {
    contacts,
    count,
    canExport: count > 0,
    fileName: selectedExportFileName(file?.name, count),
  }
}
