import { compareForCleanup, compareTwoFiles, diffContacts } from './compare.js'
import { findDuplicateGroups } from './duplicates.js'
import { buildFileExportPlan, buildSelectedExportPlan } from './export-file.js'
import { checkVcardText, inspectVcardBytes } from './vcard-check.js'
import { serializeVCardFile } from './vcard-writer.js'
import { getImageDimensions, getPhotoInfo } from './media-fields.js'

async function thumbnail(unknownLines) {
  const { bytes, mimeType, kind, display } = getPhotoInfo({ unknownLines })
  if (kind !== 'embedded') return { kind, display }

  const { width, height } = getImageDimensions(bytes)
  const scale = Math.min(1, 192 / Math.max(width, height))
  const resizeWidth = Math.max(1, Math.round(width * scale))
  const resizeHeight = Math.max(1, Math.round(height * scale))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }), { resizeWidth, resizeHeight })
  try {
    const canvas = new OffscreenCanvas(resizeWidth, resizeHeight)
    canvas.getContext('2d').drawImage(bitmap, 0, 0, resizeWidth, resizeHeight)
    return { kind, display, blob: await canvas.convertToBlob() }
  } finally {
    bitmap.close()
  }
}

const operations = {
  inspectVcardBytes,
  checkContacts: (contacts) => checkVcardText(serializeVCardFile(contacts)),
  findDuplicateGroups,
  duplicateCount: (contacts) => findDuplicateGroups(contacts).length,
  compareForCleanup,
  compareContacts: (a, b) => {
    const result = compareTwoFiles(a, b)
    for (const pair of result.pairs) {
      pair.diffCount = diffContacts(pair.a, pair.b).filter((row) => !row.same).length
    }
    return result
  },
  buildFileExportPlan,
  buildSelectedExportPlan,
  thumbnail,
}

self.onmessage = async ({ data: { id, operation, args } }) => {
  try {
    self.postMessage({ id, value: await operations[operation](...args) })
  } catch (error) {
    self.postMessage({ id, error: error.message || 'The operation failed.' })
  }
}
