// media-fields.js
// Pure birthday and photo logic over contact.unknownLines. BDAY and PHOTO are
// not modeled fields: the parser keeps every occurrence verbatim there and
// the writer re-emits those lines. This module only reads their values,
// appends one canonical replacement line, or removes every line, using the
// parser/writer helpers for the raw vCard syntax.

import {
  isBirthdayLine,
  parseBirthdayLine,
  isPhotoLine,
  parsePhotoLine,
} from './vcard-parser.js'
import { formatBirthdayLine, formatPhotoLine } from './vcard-writer.js'

/** Largest file accepted by the editor's photo input. */
export const MAX_UPLOAD_PHOTO_BYTES = 10 * 1024 * 1024
/** Read and write use the same size cap so a stored photo can be shown. */
export const MAX_PHOTO_BYTES = MAX_UPLOAD_PHOTO_BYTES
export const MAX_DISPLAY_PHOTO_BYTES = MAX_PHOTO_BYTES
/** Largest image, in pixels, that may be decoded for a preview. */
export const MAX_PHOTO_PIXELS = 40_000_000

const NO_YEAR_INPUT_YEAR = '2000'
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1)
  for (let i = 0; i < BASE64.length; i++) table[BASE64.charCodeAt(i)] = i
  return table
})()

function unknownLinesOf(contact) {
  return Array.isArray(contact?.unknownLines) ? contact.unknownLines : []
}

function isRealDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= days[month - 1]
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function birthdayNone() {
  return { kind: 'none', raw: '', canonical: '', dateValue: '', year: null, month: null, day: null, display: '' }
}

function birthdayUnusual(raw) {
  const text = String(raw ?? '')
  const shown = text.length > 200 ? `${text.slice(0, 200)}…` : text
  return {
    kind: 'unusual',
    raw: text,
    canonical: '',
    dateValue: '',
    year: null,
    month: null,
    day: null,
    display: `Birthday (unusual format): ${shown || '(empty)'}`,
  }
}

function birthdayDate(year, month, day) {
  const canonical = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
  return {
    kind: 'date',
    raw: canonical,
    canonical,
    dateValue: canonical,
    year,
    month,
    day,
    display: canonical,
  }
}

function birthdayYearMonth(year, month) {
  const canonical = `${String(year).padStart(4, '0')}-${pad2(month)}`
  return {
    kind: 'date',
    raw: canonical,
    canonical,
    dateValue: '',
    year,
    month,
    day: null,
    display: canonical,
  }
}

function birthdayYearOnly(year) {
  const canonical = String(year).padStart(4, '0')
  return {
    kind: 'date',
    raw: canonical,
    canonical,
    dateValue: '',
    year,
    month: null,
    day: null,
    display: canonical,
  }
}

function birthdayNoYear(month, day) {
  const canonical = `--${pad2(month)}-${pad2(day)}`
  return {
    kind: 'noyear',
    raw: canonical,
    canonical,
    dateValue: `${NO_YEAR_INPUT_YEAR}-${pad2(month)}-${pad2(day)}`,
    year: null,
    month,
    day,
    display: `${pad2(month)}-${pad2(day)} (no year)`,
  }
}

function parseBirthdayValue(value) {
  const text = String(value ?? '').trim()
  if (!text) return birthdayUnusual(text)

  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    if (!isRealDate(year, month, day)) return birthdayUnusual(text)
    return year === 1604 ? birthdayNoYear(month, day) : birthdayDate(year, month, day)
  }

  match = text.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    if (!isRealDate(year, month, day)) return birthdayUnusual(text)
    return year === 1604 ? birthdayNoYear(month, day) : birthdayDate(year, month, day)
  }

  match = text.match(/^--(\d{2})-(\d{2})$/)
  if (match) {
    const month = Number(match[1])
    const day = Number(match[2])
    // No year means 29 February is allowed; validate against a leap year.
    if (!isRealDate(2000, month, day)) return birthdayUnusual(text)
    return birthdayNoYear(month, day)
  }

  match = text.match(/^--(\d{2})(\d{2})$/)
  if (match) {
    const month = Number(match[1])
    const day = Number(match[2])
    if (!isRealDate(2000, month, day)) return birthdayUnusual(text)
    return birthdayNoYear(month, day)
  }

  // RFC 6350 allows reduced date-and-or-time values.
  match = text.match(/^(\d{4})-(\d{2})$/)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    if (month < 1 || month > 12) return birthdayUnusual(text)
    return birthdayYearMonth(year, month)
  }

  match = text.match(/^(\d{4})$/)
  if (match) return birthdayYearOnly(Number(match[1]))

  return birthdayUnusual(text)
}

/** Read the first BDAY line on a contact. Handles group prefixes, parameters
 * and any case. Returns none/date/noyear/unusual. */
export function getBirthday(contact) {
  for (const line of unknownLinesOf(contact)) {
    if (typeof line !== 'string' || !isBirthdayLine(line)) continue
    return parseBirthdayValue(parseBirthdayLine(line))
  }
  return birthdayNone()
}

/** True for a real YYYY-MM-DD, YYYY-MM, YYYY or --MM-DD birthday value. */
export function isValidBirthdayValue(value) {
  const info = parseBirthdayValue(value)
  return info.kind === 'date' || info.kind === 'noyear'
}

/** Turn a date-input value into the value written to BDAY. An empty,
 * malformed or impossible input returns ''. */
export function birthdayValueFromInput(dateValue, noYear) {
  const text = String(dateValue ?? '')
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return ''
  if (!isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))) return ''
  return noYear ? `--${match[2]}-${match[3]}` : text
}

/** Replace every BDAY line with one canonical line. Invalid input leaves the
 * contact unchanged. */
export function setBirthday(contact, value) {
  if (!contact || typeof contact !== 'object') return contact ?? null
  const info = parseBirthdayValue(value)
  if (info.kind !== 'date' && info.kind !== 'noyear') return contact
  const unknownLines = unknownLinesOf(contact).filter((line) => !isBirthdayLine(line))
  unknownLines.push(formatBirthdayLine(info.canonical))
  return { ...contact, unknownLines }
}

/** Remove every BDAY line. Returns the same contact when there was none. */
export function removeBirthday(contact) {
  if (!contact || typeof contact !== 'object') return contact ?? null
  const lines = unknownLinesOf(contact)
  const unknownLines = lines.filter((line) => !isBirthdayLine(line))
  return unknownLines.length === lines.length ? contact : { ...contact, unknownLines }
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value
  if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value)
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (Array.isArray(value)) return Uint8Array.from(value)
  return null
}

function bytesToBase64(value) {
  const bytes = toBytes(value)
  if (!bytes || bytes.length === 0) return ''
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    const n = (a << 16) | (b << 8) | c
    out += BASE64[(n >> 18) & 63]
    out += BASE64[(n >> 12) & 63]
    out += i + 1 < bytes.length ? BASE64[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? BASE64[n & 63] : '='
  }
  return out
}

function base64ToBytes(text) {
  const clean = String(text ?? '').replace(/\s+/g, '')
  if (!clean || clean.length % 4 === 1) return null
  const pad = (4 - (clean.length % 4)) % 4
  const padded = clean + '='.repeat(pad)
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded)) return null

  const outputLength = (padded.length / 4) * 3 - (padded.endsWith('==') ? 2 : padded.endsWith('=') ? 1 : 0)
  const out = new Uint8Array(outputLength)
  let offset = 0
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_LOOKUP[padded.charCodeAt(i)]
    const c1 = BASE64_LOOKUP[padded.charCodeAt(i + 1)]
    const c2 = padded[i + 2] === '=' ? -1 : BASE64_LOOKUP[padded.charCodeAt(i + 2)]
    const c3 = padded[i + 3] === '=' ? -1 : BASE64_LOOKUP[padded.charCodeAt(i + 3)]
    if (c0 < 0 || c1 < 0 || c2 < -1 || c3 < -1) return null
    out[offset++] = (c0 << 2) | (c1 >> 4)
    if (c2 >= 0) {
      out[offset++] = ((c1 & 15) << 4) | (c2 >> 2)
      if (c3 >= 0) out[offset++] = ((c2 & 3) << 6) | c3
    }
  }
  return offset === outputLength ? out : out.slice(0, offset)
}

function photoBytesFromBase64(text) {
  if (typeof text !== 'string') return null
  // Reject clearly oversized input before copying or decoding it.
  if (text.length > MAX_PHOTO_BYTES * 2) return null
  const clean = text.replace(/\s+/g, '')
  const maxBase64 = Math.ceil(MAX_PHOTO_BYTES / 3) * 4
  if (!clean || clean.length > maxBase64) return null
  return base64ToBytes(clean)
}

/** JPEG/PNG/GIF/WebP detection from the decoded bytes. SVG and everything
 * else returns ''. A JPEG needs at least one byte after the signature. */
export function detectImageType(value) {
  const bytes = toBytes(value)
  if (!bytes) return ''
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'JPEG'
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'PNG'
  }
  if (bytes.length >= 6) {
    const signature = String.fromCharCode(...bytes.subarray(0, 6))
    if (signature === 'GIF87a' || signature === 'GIF89a') return 'GIF'
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  ) {
    return 'WebP'
  }
  return ''
}

function jpegDimensions(bytes) {
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++
      continue
    }
    let marker = bytes[offset + 1]
    while (marker === 0xff) {
      offset++
      marker = bytes[offset + 1]
    }
    offset += 2
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (offset + 1 >= bytes.length) return null
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length) return null
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    if (isSof) {
      if (length < 7) return null
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4]
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6]
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += length
  }
  return null
}

function webpDimensions(bytes) {
  const size = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)
  if (size < 4 || size + 8 > bytes.length) return null
  const chunk = String.fromCharCode(...bytes.subarray(12, 16))
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
    return { width, height }
  }
  if (chunk === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null
    const width = 1 + (bytes[21] | ((bytes[22] & 0x3f) << 8))
    const height = 1 + ((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10))
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8 ') {
    if (bytes.length < 30) return null
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff
    return { width, height }
  }
  return null
}

/** Width and height from a PNG/JPEG/GIF/WebP header, or null when the
 * structure is not recognised. */
export function getImageDimensions(value) {
  const bytes = toBytes(value)
  if (!bytes) return null
  const type = detectImageType(bytes)
  if (type === 'PNG') {
    if (bytes.length < 33 || bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13) return null
    if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (type === 'GIF') {
    if (bytes.length < 10) return null
    const width = bytes[6] | (bytes[7] << 8)
    const height = bytes[8] | (bytes[9] << 8)
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (type === 'WebP') return webpDimensions(bytes)
  if (type === 'JPEG') return jpegDimensions(bytes)
  return null
}

function withinPixelCap(dimensions) {
  return dimensions !== null && dimensions.width * dimensions.height <= MAX_PHOTO_PIXELS
}

/** The editor's photo input accepts JPEG, PNG and WebP only. */
export function isUploadImageType(type) {
  return type === 'JPEG' || type === 'PNG' || type === 'WebP'
}

function mimeTypeForImage(type) {
  if (type === 'JPEG') return 'image/jpeg'
  if (type === 'PNG') return 'image/png'
  if (type === 'GIF') return 'image/gif'
  if (type === 'WebP') return 'image/webp'
  return ''
}

function formatPhotoSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function photoResult(kind, raw, extra = {}) {
  return {
    kind,
    raw,
    type: '',
    mimeType: '',
    bytes: null,
    byteLength: 0,
    display: '',
    message: '',
    ...extra,
  }
}

function photoLink(raw) {
  return photoResult('link', raw, { display: 'Linked photo (not loaded)', message: 'Linked photo (not loaded)' })
}

function photoInvalid(raw) {
  return photoResult('invalid', raw, { display: 'Photo cannot be shown.', message: 'Photo cannot be shown.' })
}

function photoEmbedded(raw, bytes, type) {
  return photoResult('embedded', raw, {
    type,
    mimeType: mimeTypeForImage(type),
    bytes,
    byteLength: bytes.length,
    display: `Photo: ${type}, ${formatPhotoSize(bytes.length)}`,
  })
}

/** Read the first usable PHOTO line on a contact. Links are never fetched.
 * Embedded data is decoded and accepted only when its structure is clear,
 * it is at most MAX_PHOTO_BYTES, and it is under the pixel cap. Invalid lines
 * are skipped so a later valid PHOTO can still be shown. */
export function getPhotoInfo(contact) {
  let sawInvalid = false
  for (const line of unknownLinesOf(contact)) {
    if (typeof line !== 'string' || !isPhotoLine(line)) continue
    const parsed = parsePhotoLine(line)
    if (!parsed) {
      sawInvalid = true
      continue
    }

    const value = parsed.value
    const isDataUri = value.slice(0, 5).toLowerCase() === 'data:'
    if (!isDataUri && (parsed.valueType === 'uri' || /^[a-z][a-z0-9+.-]*:/i.test(value))) {
      return photoLink(line)
    }

    let base64 = value
    if (isDataUri) {
      const comma = value.indexOf(',')
      if (comma === -1) {
        sawInvalid = true
        continue
      }
      const meta = value.slice(5, comma).toLowerCase()
      if (!meta.includes(';base64')) {
        sawInvalid = true
        continue
      }
      base64 = value.slice(comma + 1)
    }

    if (!isDataUri && parsed.encoding && parsed.encoding !== 'b' && parsed.encoding !== 'base64') {
      sawInvalid = true
      continue
    }

    const bytes = photoBytesFromBase64(base64)
    if (!bytes || bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
      sawInvalid = true
      continue
    }
    const type = detectImageType(bytes)
    if (!type) {
      sawInvalid = true
      continue
    }
    if (!withinPixelCap(getImageDimensions(bytes))) {
      sawInvalid = true
      continue
    }
    return photoEmbedded(line, bytes, type)
  }
  return sawInvalid ? photoInvalid('') : photoResult('none', '')
}

/** Replace every PHOTO line with one JPEG line. Non-JPEG or empty bytes leave
 * the contact unchanged. */
export function setPhoto(contact, jpegBytes) {
  if (!contact || typeof contact !== 'object') return contact ?? null
  const bytes = toBytes(jpegBytes)
  if (!bytes || bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return contact
  if (detectImageType(bytes) !== 'JPEG') return contact
  if (!withinPixelCap(getImageDimensions(bytes))) return contact
  const unknownLines = unknownLinesOf(contact).filter((line) => !isPhotoLine(line))
  unknownLines.push(formatPhotoLine(bytesToBase64(bytes)))
  return { ...contact, unknownLines }
}

/** Remove every PHOTO line. Returns the same contact when there was none. */
export function removePhoto(contact) {
  if (!contact || typeof contact !== 'object') return contact ?? null
  const lines = unknownLinesOf(contact)
  const unknownLines = lines.filter((line) => !isPhotoLine(line))
  return unknownLines.length === lines.length ? contact : { ...contact, unknownLines }
}

/** Number of contacts that carry at least one of the ticked field kinds. */
export function countMediaRemovals(contacts, options) {
  const photos = options?.photos === true
  const birthdays = options?.birthdays === true
  if (!photos && !birthdays) return 0
  let count = 0
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    let found = false
    for (const line of unknownLinesOf(contact)) {
      if (typeof line !== 'string') continue
      if ((photos && isPhotoLine(line)) || (birthdays && isBirthdayLine(line))) {
        found = true
        break
      }
    }
    if (found) count++
  }
  return count
}
