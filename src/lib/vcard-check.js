// vcard-check.js
// Read-only structural checks for raw vCard text. This module is allowed to
// read raw lines (like vcard-parser.js / vcard-writer.js) but never changes a
// contact: it only reports problems. `checkVcardText` must never throw, no
// matter what bytes reached the decoder.

import { continuationEncoding, getPropertyName, isBase64Continuation, isPropertyStart, parseVCardFile } from './vcard-parser.js'

export const MAX_VISIBLE_ISSUES = 100
const MAX_STORED_ISSUES = 2000
/** Stop retaining per-card lines past this point; the check stays bounded. */
export const MAX_CHECK_CARD_LINES = 10_000
export const MAX_CHECK_FILE_CHARS = 20 * 1024 * 1024
export const MAX_CHECK_LINES = 250_000

/** Count line breaks without allocating a line array. */
function countLineBreaks(text) {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 10) count++
    else if (code === 13) {
      count++
      if (text.charCodeAt(i + 1) === 10) i++
    }
  }
  return count
}
const KNOWN_VERSIONS = new Set(['2.1', '3.0', '4.0'])
const VERSION_ORDER = ['2.1', '3.0', '4.0', 'unknown']

function asText(value) {
  try {
    return typeof value === 'string' ? value : String(value ?? '')
  } catch {
    return ''
  }
}

function countReplacementCharacters(text) {
  let count = 0
  for (const ch of text) if (ch === '\uFFFD') count++
  return count
}

/** Decode file bytes using only an explicit BOM, or UTF-8 when there is none.
 * Returns the decoded text and how many U+FFFD replacement characters it
 * contains, so the UI can tell the user the import was lossy. */
export function decodeVcardBytes(bytes) {
  return decodeFile(bytes, false)
}

function decodeFile(bytes, forImport) {
  let view
  try {
    if (bytes instanceof Uint8Array) view = bytes
    else if (bytes instanceof ArrayBuffer) view = new Uint8Array(bytes)
    else if (ArrayBuffer.isView(bytes)) view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    else view = new Uint8Array(0)
  } catch {
    view = new Uint8Array(0)
  }

  let encoding = 'utf-8'
  let bom = ''
  let start = 0
  if (view.length >= 3 && view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) {
    encoding = 'utf-8'
    bom = 'utf-8'
    start = 3
  } else if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    encoding = 'utf-16le'
    bom = 'utf-16le'
    start = 2
  } else if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    encoding = 'utf-16be'
    bom = 'utf-16be'
    start = 2
  }

  let text = ''
  try {
    text = new TextDecoder(encoding, { fatal: false }).decode(view.subarray(start))
  } catch {
    try {
      text = new TextDecoder('utf-8', { fatal: false }).decode(view.subarray(start))
    } catch {
      text = ''
    }
  }

  const replacementCount = countReplacementCharacters(text)
  let byteEncoded = false
  // Keep original octets until their property headers can supply CHARSET.
  // ASCII-only files (including ordinary QP) need no second decoding pass.
  const rawCharset = forImport && !bom && /^VERSION:2\.1\s*$/im.test(text) &&
    /^[^:\r\n]+;CHARSET=[^:\r\n]+:[^\r\n]*[^\x00-\x7f\r\n]/im.test(text)
  if (forImport && encoding === 'utf-8' && (rawCharset || replacementCount > 0)) {
    const chunks = []
    for (let i = start; i < view.length; i += 8192) {
      chunks.push(String.fromCharCode(...view.subarray(i, i + 8192)))
    }
    text = chunks.join('')
    byteEncoded = true
  }
  return { text, encoding, bom, replacementCount, ...(byteEncoded ? { byteEncoded } : {}) }
}

export function inspectVcardBytes(bytes) {
  const { text, byteEncoded } = decodeFile(bytes, true)
  return { ...parseVCardFile(text, { byteEncoded }), check: checkVcardText(text) }
}

function isBeginLine(line) {
  return line.length <= 11 && /^BEGIN:VCARD$/i.test(line.trim())
}

function isEndLine(line) {
  return line.length <= 9 && /^END:VCARD$/i.test(line.trim())
}

function parameterValue(left, name) {
  const semi = left.indexOf(';')
  if (semi === -1) return null
  const parts = left.slice(semi + 1).split(';')
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim().toUpperCase() === name) return part.slice(eq + 1).trim()
  }
  return null
}

function valueOf(line) {
  const colon = line.indexOf(':')
  return colon === -1 ? '' : line.slice(colon + 1).trim()
}

function clipped(value, length = 60) {
  const text = String(value ?? '')
  return text.length <= length ? text : `${text.slice(0, length)}…`
}

/** Scan raw vCard text and report structural problems. Never throws. */
export function checkVcardText(rawText) {
  const result = {
    cards: 0,
    versions: Object.create(null),
    issues: [],
    totals: { error: 0, warning: 0, information: 0 },
    issueCount: 0,
    issuesTruncated: false,
    kindGroups: 0,
  }

  function add(severity, code, line, card, message) {
    const key = severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'information'
    result.totals[key]++
    result.issueCount++
    if (result.issues.length < MAX_STORED_ISSUES) {
      result.issues.push({
        severity: key,
        code,
        line: Number.isFinite(line) && line > 0 ? Math.floor(line) : 0,
        card: Number.isFinite(card) && card > 0 ? Math.floor(card) : 0,
        message: String(message ?? ''),
      })
    } else {
      result.issuesTruncated = true
    }
  }

  try {
    let text = asText(rawText)
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)

    if (text.trim() === '') {
      add('error', 'empty-file', 1, 0, 'The file is empty.')
      return result
    }

    if (text.length > MAX_CHECK_FILE_CHARS) {
      add(
        'error',
        'file-too-large',
        1,
        0,
        `The file is too large to check (limit ${Math.round(MAX_CHECK_FILE_CHARS / (1024 * 1024))} MB).`
      )
      return result
    }
    if (countLineBreaks(text) > MAX_CHECK_LINES) {
      add(
        'error',
        'file-too-many-lines',
        1,
        0,
        `The file has too many lines to check (limit ${MAX_CHECK_LINES}).`
      )
      return result
    }

    const lines = text.split(/\r\n|\r|\n/)
    const seenUids = new Map()
    let card = null
    let cardIndex = 0
    let previous = ''
    let continuation

    function finishCard(current) {
      let hasFn = false
      let hasN = false
      let kindIsGroup = false

      for (const entry of current.lines) {
        const name = getPropertyName(entry.text)
        if (name === 'FN') hasFn = true
        if (name === 'N') hasN = true

        if (name === 'UID') {
          const uid = valueOf(entry.text)
          if (uid) {
            const firstLine = seenUids.get(uid)
            if (firstLine === undefined) seenUids.set(uid, entry.line)
            else {
              add(
                'information',
                'duplicate-uid',
                entry.line,
                current.index,
                `UID "${clipped(uid)}" already appears on line ${firstLine}.`
              )
            }
          }
        }

        if (name === 'KIND' && valueOf(entry.text).toLowerCase() === 'group') kindIsGroup = true
      }

      if (!current.version) {
        add('error', 'missing-version', current.beginLine, current.index, 'The card has no VERSION line.')
      } else {
        if (!KNOWN_VERSIONS.has(current.version)) {
          add(
            'error',
            'unknown-version',
            current.versionLine,
            current.index,
            `VERSION "${clipped(current.version)}" is not 2.1, 3.0 or 4.0.`
          )
        }
        if (current.lines[0]?.line !== current.versionLine) {
          add(
            'warning',
            'version-not-after-begin',
            current.versionLine,
            current.index,
            'VERSION is not the first line after BEGIN:VCARD.'
          )
        }
      }

      if (!hasFn) {
        if (current.version === '2.1') {
          // FN is optional in vCard 2.1; N carries the name.
          add('warning', 'missing-fn', current.beginLine, current.index, 'The card has no FN line.')
        } else {
          add('error', 'missing-fn', current.beginLine, current.index, 'The card has no FN line.')
        }
      }
      if (current.version === '3.0' && !hasN) {
        add('warning', 'missing-n', current.beginLine, current.index, 'The vCard 3.0 card has no N line.')
      }

      if (current.version === '4.0') {
        for (const entry of current.lines) {
          const colon = entry.text.indexOf(':')
          if (colon === -1) continue
          const left = entry.text.slice(0, colon)
          const encoding = parameterValue(left, 'ENCODING')
          if (encoding && encoding.toUpperCase() === 'QUOTED-PRINTABLE') {
            add(
              'error',
              'quoted-printable-in-4.0',
              entry.line,
              current.index,
              'QUOTED-PRINTABLE is not allowed in a vCard 4.0 card.'
            )
          }
          if (parameterValue(left, 'CHARSET') !== null) {
            add('warning', 'charset-in-4.0', entry.line, current.index, 'CHARSET is not allowed in a vCard 4.0 card.')
          }
        }
      }

      const versionKey = current.version && KNOWN_VERSIONS.has(current.version) ? current.version : 'unknown'
      result.versions[versionKey] = (result.versions[versionKey] ?? 0) + 1
      if (kindIsGroup) result.kindGroups++
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const lineNumber = i + 1

      if (line === '') continue

      if (isBeginLine(line)) {
        previous = ''
        if (card) {
          add(
            'error',
            'nested-begin',
            lineNumber,
            card.index + 1,
            'BEGIN:VCARD appeared before the previous card ended.'
          )
          add('error', 'begin-without-end', card.beginLine, card.index, 'This BEGIN:VCARD has no matching END:VCARD.')
          finishCard(card)
        }
        card = {
          index: ++cardIndex,
          beginLine: lineNumber,
          lines: [],
          version: '',
          versionLine: 0,
          overflow: false,
        }
        result.cards++
        continue
      }

      if (isEndLine(line)) {
        if (!card) {
          add('error', 'end-without-begin', lineNumber, 0, 'END:VCARD has no matching BEGIN:VCARD.')
        } else {
          finishCard(card)
          card = null
        }
        continue
      }

      if (!card) continue
      // Once a card is over the retention cap, stop doing per-line work.
      if (card.overflow) continue
      if (!line) {
        previous = ''
        continue
      }
      const folded = /^[ \t]/.test(line)
      if (previous && (folded || previous.endsWith('=') || !line.includes(':'))) {
        continuation ??= continuationEncoding(previous, card.version === '2.1')
        if (folded || (continuation === 'base64' && isBase64Continuation(line)) ||
            (continuation === 'quoted-printable' && previous.endsWith('=') && !isPropertyStart(line))) {
          // Only the last physical line matters once we know the encoding.
          previous = line
          continue
        }
      }
      if (folded) continue
      previous = line
      continuation = undefined

      if (line.indexOf(':') === -1) {
        add('error', 'line-without-colon', lineNumber, card.index, 'This line has no colon.')
      } else {
        const name = getPropertyName(line)
        if (name === 'VERSION' && !card.version) {
          card.version = valueOf(line)
          card.versionLine = lineNumber
        }
      }

      if (card.lines.length < MAX_CHECK_CARD_LINES) {
        card.lines.push({ text: line, line: lineNumber })
      } else if (!card.overflow) {
        card.overflow = true
        add(
          'warning',
          'card-too-many-properties',
          lineNumber,
          card.index,
          `This card has more than ${MAX_CHECK_CARD_LINES} properties; later lines were not checked.`
        )
      }
    }

    if (card) {
      add('error', 'begin-without-end', card.beginLine, card.index, 'This BEGIN:VCARD has no matching END:VCARD.')
      finishCard(card)
    }

    const replacementCount = countReplacementCharacters(text)
    if (replacementCount > 0) {
      const firstLine =
        lines.findIndex((line) => line.includes('\uFFFD')) + 1
      add(
        'warning',
        'replacement-character',
        firstLine,
        0,
        `${replacementCount} replacement character${replacementCount === 1 ? '' : 's'} (U+FFFD) found; the text was damaged while decoding.`
      )
    }

    if (result.kindGroups > 0) {
      add(
        'information',
        'kind-group',
        0,
        0,
        `${result.kindGroups} card${result.kindGroups === 1 ? ' has' : 's have'} KIND:group.`
      )
    }
  } catch {
    add('error', 'check-failed', 0, 0, 'The file could not be checked.')
  }

  return result
}

/** Presentation-ready summary: sorted version counts, the 100-issue cap, and
 * the counts used by the banner. Accepts a missing/old check object. */
export function summarizeCheck(check) {
  const safe = check && typeof check === 'object' ? check : {}
  const totals = safe.totals && typeof safe.totals === 'object' ? safe.totals : {}
  const issues = Array.isArray(safe.issues) ? safe.issues.filter((issue) => issue && typeof issue === 'object') : []
  const totalIssues = Number.isFinite(safe.issueCount) ? Math.max(issues.length, safe.issueCount) : issues.length
  const visibleIssues = issues.slice(0, MAX_VISIBLE_ISSUES)
  const versions = VERSION_ORDER.map((version) => ({
    version,
    count: Number(safe.versions?.[version] ?? 0),
  })).filter((entry) => entry.count > 0)

  return {
    cards: Number.isFinite(safe.cards) ? safe.cards : 0,
    versions,
    issues: visibleIssues,
    totalIssues,
    hiddenIssues: Math.max(0, totalIssues - visibleIssues.length),
    errors: Number(totals.error ?? 0),
    warnings: Number(totals.warning ?? 0),
    information: Number(totals.information ?? 0),
    kindGroups: Number(safe.kindGroups ?? 0),
  }
}

/** The one import-problem banner. Empty when there are no errors. */
export function checkBannerText(errorCount) {
  const count = Number.isFinite(errorCount) ? Math.max(0, Math.floor(errorCount)) : 0
  return count > 0 ? `${count} problems found. Open 'Check file' for details.` : ''
}
