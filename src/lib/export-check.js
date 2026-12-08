// export-check.js
// Pure export verification: re-parse the text we are about to download and
// compare it with the contacts it came from, using the app's own parser and
// the same isIdentical() rules the duplicate finder uses. Version-specific
// differences the writer is supposed to make (PREF spelling, INTERNET,
// embedded-photo syntax, charset cleanup) are canonicalized on both sides so
// a correct export reports zero differences.

import { getPropertyName, parsePhotoLine, parseVCardFile, propertyGroup } from './vcard-parser.js'
import { convertUnknownLine } from './vcard-writer.js'
import { diffContacts } from './compare.js'
import { isIdentical } from './duplicates.js'
import { checkVcardText } from './vcard-check.js'

export const MAX_VISIBLE_EXPORT_DIFFERENCES = 50

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function canonicalType(type) {
  return String(type ?? '')
    .split(/[,;]/)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token && token !== 'internet')
    .sort()
    .join(',')
}

function canonicalUnknownLine(line, version, sourceVersion, retainedLines, report) {
  if (typeof line !== 'string') return ''
  if (!report && retainedLines.has(line)) return line
  const converted = convertUnknownLine(line, version, sourceVersion, report)
  if (converted === null) return null
  if (converted === line && retainedLines.has(line)) return line
  if (getPropertyName(converted) === 'PHOTO') {
    const parsed = parsePhotoLine(converted)
    if (parsed) {
      const group = propertyGroup(converted)
      const property = group ? `${group}.PHOTO` : 'PHOTO'
      const value = String(parsed.value ?? '')
      if (value.slice(0, 5).toLowerCase() === 'data:') {
        const comma = value.indexOf(',')
        if (comma !== -1) {
          const mime = value
            .slice(5, comma)
            .split(';')[0]
            .trim()
            .toLowerCase()
          return `${property}:${mime}:base64:${value.slice(comma + 1).replace(/\s+/g, '')}`
        }
      }
      if (parsed.encoding === 'b' || parsed.encoding === 'base64') {
        const type = String(parsed.type ?? '')
          .toLowerCase()
          .split(/[,;]/)[0]
          .trim()
        return `${property}:${type}:base64:${value.replace(/\s+/g, '')}`
      }
    }
  }
  return converted
}

function physicalLines(text) {
  const lines = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
  const out = []
  for (const [index, line] of lines.entries()) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) out[out.length - 1].text += line.slice(1)
    else out.push({ text: line, number: index + 1 })
  }
  return out
}

/** Independent output-syntax checks the model comparison cannot see. Invalid
 * base64 that was already in the source is passed through unchanged (the app
 * must never silently drop or rewrite an unknown line), so only newly written
 * invalid payloads count. */
function syntaxDifferences(text, sourceList, retainedLines) {
  const differences = []
  const lines = physicalLines(text)
  const retainedLineNumbers = new Set()
  if (retainedLines.size) {
    for (const line of lines) if (retainedLines.has(line.text)) retainedLineNumbers.add(line.number)
  }
  const outputIssues = new Set(['missing-fn', 'missing-n', 'missing-version', 'quoted-printable-in-4.0', 'charset-in-4.0'])
  if (text || sourceList.length) {
    for (const issue of checkVcardText(text).issues) {
      if (!outputIssues.has(issue.code)) continue
      if ((issue.code === 'quoted-printable-in-4.0' || issue.code === 'charset-in-4.0') &&
          retainedLineNumbers.has(issue.line)) continue
      differences.push({ label: `Line ${issue.line} · Output syntax`, expected: 'Valid vCard syntax', actual: issue.message })
    }
  }
  const inherited = new Set()
  for (const contact of Array.isArray(sourceList) ? sourceList : []) {
    for (const line of Array.isArray(contact?.unknownLines) ? contact.unknownLines : []) {
      if (getPropertyName(line) !== 'PHOTO') continue
      const parsed = parsePhotoLine(line)
      if (!parsed) continue
      const value = String(parsed.value ?? '')
      if (parsed.encoding === 'b' || parsed.encoding === 'base64') {
        inherited.add(value.replace(/\s+/g, ''))
      } else if (value.slice(0, 5).toLowerCase() === 'data:') {
        const comma = value.indexOf(',')
        if (comma !== -1) inherited.add(value.slice(comma + 1).replace(/\s+/g, ''))
      }
    }
  }
  for (const line of lines) {
    if (getPropertyName(line.text) !== 'PHOTO') continue
    const parsed = parsePhotoLine(line.text)
    if (!parsed || (parsed.encoding !== 'b' && parsed.encoding !== 'base64')) continue
    const payload = String(parsed.value ?? '').replace(/\s+/g, '')
    if (inherited.has(payload)) continue
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload) || payload.length % 4 !== 0) {
      differences.push({
        label: `Card line ${line.number} · PHOTO`,
        expected: 'Valid base64 for ENCODING=b',
        actual: payload.slice(0, 60),
      })
    }
  }
  return differences
}

function canonicalContact(contact, version, retainedLines, report) {
  const source = contact && typeof contact === 'object' ? contact : {}
  const convert = (line) => convertUnknownLine(line, version, source.sourceVersion,
    report && ((message, preserved) => report(line, message, preserved)))
  const canonicalRaw = (line) => line ? convert(line) : ''
  return {
    ...source,
    sourceVersion: version,
    nRawLine: canonicalRaw(source.nRawLine),
    orgRawLine: canonicalRaw(source.orgRawLine),
    nicknameRawLine: canonicalRaw(source.nicknameRawLine),
    primaryHeaders: source.sourceVersion === '2.1' && source.primaryHeaders
      ? Object.fromEntries(Object.entries(source.primaryHeaders).map(([field, header]) => [field, convert(header)]))
      : source.primaryHeaders,
    tel: asArray(source.tel).map((item) => ({ ...item, type: canonicalType(item?.type) })),
    email: asArray(source.email).map((item) => ({ ...item, type: canonicalType(item?.type) })),
    url: asArray(source.url).map((item) => ({ ...item, type: canonicalType(item?.type) })),
    adr: asArray(source.adr).map((item) => ({
      ...item, type: canonicalType(item?.type), rawLine: item?.rawLine ? convertUnknownLine(item.rawLine, '4.0') : '',
    })),
    extraModeledLines: asArray(source.extraModeledLines).map(convert),
    unknownLines: asArray(source.unknownLines)
      .map((line) => canonicalUnknownLine(line, version, source.sourceVersion, retainedLines,
        report && ((message, preserved) => report(line, message, preserved))))
      .filter((line) => line !== null),
  }
}

function parseErrorDifference() {
  return {
    label: 'Parse error',
    expected: 'Readable vCard text',
    actual: 'The parser could not read the export.',
  }
}

/** Compare source contacts with the text the writer produced for them.
 * Returns { differences, count, ok }. Never throws. */
export function checkExportedContacts(contacts, text, version = '3.0') {
  const target = version === '4.0' ? '4.0' : '3.0'
  const sourceList = Array.isArray(contacts) ? contacts : []
  const differences = []

  let reparsed
  try {
    reparsed = parseVCardFile(String(text ?? '')).contacts
  } catch {
    return { differences: [parseErrorDifference()], count: 1, ok: false }
  }

  const retainedLines = new Set()
  const source = sourceList.map((contact, index) => canonicalContact(contact, target, retainedLines, (line, actual, preserved = true) => {
    if (preserved) retainedLines.add(line)
    differences.push({
      label: 'Contact ' + (index + 1) + ' (' + String(contact?.fn ?? '').replace(/\s+/g, ' ').slice(0, 60) + ') · ' +
        (getPropertyName(line) || 'Unrecognized line'),
      kind: preserved ? 'retained-source' : 'omission',
      expected: 'Convertible to vCard ' + target,
      actual,
    })
  }))
  const parsed = reparsed.map((contact) => canonicalContact(contact, target, retainedLines))

  differences.push(...syntaxDifferences(text, sourceList, retainedLines))

  if (source.length !== parsed.length) {
    differences.push({
      label: 'Card count',
      expected: String(source.length),
      actual: String(parsed.length),
    })
  }

  const shared = Math.min(source.length, parsed.length)
  for (let i = 0; i < shared; i++) {
    if (isIdentical(source[i], parsed[i])) continue
    const rows = diffContacts(source[i], parsed[i]).filter((row) => !row.same)
    if (rows.length === 0) {
      differences.push({
        label: `Contact ${i + 1}`,
        expected: 'Same fields',
        actual: 'Fields or property order changed',
      })
      continue
    }
    for (const row of rows) {
      differences.push({
        label: `Contact ${i + 1} · ${row.label}`,
        expected: row.a,
        actual: row.b,
      })
    }
  }

  return { differences, count: differences.length, ok: differences.length === 0 }
}

function clip(value, limit = 300) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

/** The dialog's presentation model: at most 50 rows, each value clipped so a
 * damaged 5 MB note cannot freeze the UI. */
export function summarizeExportDifferences(differences, max = MAX_VISIBLE_EXPORT_DIFFERENCES) {
  const list = asArray(differences).filter((difference) => difference && typeof difference === 'object')
  const limit = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : MAX_VISIBLE_EXPORT_DIFFERENCES
  const visible = list.slice(0, limit)
  return {
    title: `Export check found ${list.length} difference${list.length === 1 ? '' : 's'}`,
    total: list.length,
    hidden: Math.max(0, list.length - visible.length),
    rows: visible.map((difference) => ({
      label: clip(difference.label, 120),
      expected: clip(difference.expected),
      actual: clip(difference.actual),
    })),
  }
}
