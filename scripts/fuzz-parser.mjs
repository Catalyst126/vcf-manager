#!/usr/bin/env node
// Robustness fuzzer for untrusted .vcf input: 1000 deterministic inputs are
// run through parse -> write -> re-parse (3.0 and 4.0) in a worker thread, so
// a real hang can be detected and killed instead of freezing the run.
//
// Reports: crashes, operations over 2 s (or killed), data loss detected by
// export-check, injected bare CR/LF in the output, and Object.prototype
// pollution. Exit code 1 when anything was found, 0 when clean.
//
// Run: node scripts/fuzz-parser.mjs

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { parseVCardFile } from '../src/lib/vcard-parser.js'
import { serializeVCardFile } from '../src/lib/vcard-writer.js'
import { checkVcardText } from '../src/lib/vcard-check.js'
import { checkExportedContacts } from '../src/lib/export-check.js'

const TOTAL = 1000
const SEED = 0xc0ffee
const LIMIT_MS = 2000

// ---------- deterministic input generation ----------

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NASTY = [
  'a', 'Z', '0', ';', ':', ',', '\\', '\n', '\r', '\r\n', ' ', '\t', '=', '"',
  '.', '-', '_', '\u0000', '\uFFFD', 'é', '😀', '\uD800', '\uDC00', '%', '&',
  '<', '>', '+', '/', '@', '|', '{', '}', '[', ']',
]

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const NAMES = ['3.0', '4.0', '2.1', '2.1', '3.0', '4.0', '']

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)]
}

function randInt(rand, min, max) {
  return min + Math.floor(rand() * (max - min + 1))
}

function repeatTo(text, length) {
  return text.repeat(Math.ceil(length / Math.max(1, text.length))).slice(0, length)
}

function randChars(rand, length) {
  let out = ''
  for (let i = 0; i < length; i++) out += pick(rand, NASTY)
  return out
}

function randValue(rand, maxLen = 40) {
  const atoms = [
    'a', 'B', '1', ';', ',', '\\', '\\\\', '\\;', '\\,', '\\n', '\\N', ':',
    ' ', 'é', '😀', '"', '=', '\t',
  ]
  const count = randInt(rand, 0, maxLen)
  let out = ''
  for (let i = 0; i < count; i++) out += pick(rand, atoms)
  return out
}

function cardLines(rand) {
  const version = pick(rand, NAMES)
  const lines = ['BEGIN:VCARD', `VERSION:${version}`]
  lines.push(`FN:${randValue(rand)}`)
  if (rand() < 0.85) {
    lines.push(
      `N:${[randValue(rand, 8), randValue(rand, 8), randValue(rand, 5), randValue(rand, 5), randValue(rand, 5)].join(';')}`
    )
  }
  if (rand() < 0.5) lines.push(`ORG:${randValue(rand)}`)
  if (rand() < 0.5) lines.push(`TITLE:${randValue(rand)}`)
  if (rand() < 0.5) lines.push(`NOTE:${randValue(rand, 80)}`)
  if (rand() < 0.4) lines.push(`NICKNAME:${randValue(rand, 10)}`)

  for (let t = 0; t < randInt(rand, 0, 3); t++) {
    const params = rand() < 0.6 ? `;TYPE=${pick(rand, ['CELL', 'HOME', 'WORK', 'cell,pref', 'X-Mobile', '"a;b"', 'a=b', 'PREF=1'])}` : ''
    const group = rand() < 0.3 ? `${pick(rand, ['item1', 'item2', '__proto__', 'a.b', 'constructor'])}.` : ''
    lines.push(`${group}TEL${params}:${randValue(rand, 20)}`)
  }
  for (let e = 0; e < randInt(rand, 0, 2); e++) {
    lines.push(`EMAIL${rand() < 0.5 ? ';TYPE=INTERNET' : ''}:${randValue(rand, 20)}`)
  }
  for (let a = 0; a < randInt(rand, 0, 2); a++) {
    lines.push(`ADR;TYPE=HOME:${Array.from({ length: 7 }, () => randValue(rand, 8)).join(';')}`)
  }
  if (rand() < 0.4) lines.push(`URL:${randValue(rand, 20)}`)
  if (rand() < 0.5) {
    const key = pick(rand, ['X-FOO', 'X-__proto__', 'X-constructor', 'X-A-B', 'X-WEIRD KEY'])
    lines.push(`${key}:${randValue(rand, 20)}`)
  }
  if (rand() < 0.3) lines.push(`BDAY:${pick(rand, ['1990-01-02', '--01-02', '19900102', 'garbage', ''])}`)
  if (rand() < 0.3) lines.push(`CATEGORIES:${randValue(rand, 20)},${randValue(rand, 10)}`)
  if (rand() < 0.2) {
    const b64 = repeatTo(B64, randInt(rand, 8, 120))
    lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${b64}`)
  }
  if (rand() < 0.3) lines.push(`${pick(rand, ['item1', 'item3'])}.X-ABLabel:${randValue(rand, 10)}`)
  if (rand() < 0.1) lines.push('line without a colon')
  lines.push('END:VCARD')
  return lines
}

function buildInputs() {
  const rand = mulberry32(SEED)
  const inputs = []

  for (let i = 0; i < TOTAL; i++) {
    const kind = i % 21
    const tag = `k${kind}#${i}`
    let text = ''
    let name = tag

    switch (kind) {
      case 0:
        text = pick(rand, ['', '   ', '\r\n\r\n', '\uFEFF', '\uFEFFBEGIN:VCARD\r\nVERSION:3.0\r\nFN:x\r\nEND:VCARD'])
        name = `${tag} empty`
        break
      case 1:
        text = randChars(rand, randInt(rand, 1, 600))
        name = `${tag} garbage`
        break
      case 2:
        text = cardLines(rand).join(pick(rand, ['\r\n', '\n', '\r'])) + '\r\n'
        name = `${tag} card`
        break
      case 3: {
        const cards = randInt(rand, 2, 5)
        text = ''
        for (let c = 0; c < cards; c++) text += cardLines(rand).join('\r\n') + '\r\n'
        name = `${tag} ${cards} cards`
        break
      }
      case 4: {
        const length = randInt(rand, 1000, 200000)
        const pattern = pick(rand, ['A', 'a', 'a;', ';', ' ', '\\', '=', ':', '\t', 'x;TYPE=', '__proto__', '\\n'])
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${repeatTo(pattern, length)}\r\nEND:VCARD\r\n`
        name = `${tag} long line ${length}`
        break
      }
      case 5: {
        const pattern = pick(rand, [';', ':', '=', ',', '\\', '\\;', 'TYPE=', ';TYPE=', 'a;b', ' ', '.', '-', '"'])
        const count = randInt(rand, 500, 20000)
        const blob = repeatTo(pattern, count)
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nX${blob}:v\r\nX-P:${blob}\r\nFN:${blob}\r\nEND:VCARD\r\n`
        name = `${tag} separators ${count}`
        break
      }
      case 6: {
        const chunks = randInt(rand, 100, 3000)
        let value = ''
        for (let c = 0; c < chunks; c++) value += 'B'.repeat(70) + '\r\n '
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:x\r\nNOTE:${value}\r\nEND:VCARD\r\n`
        name = `${tag} folded ${chunks}`
        break
      }
      case 7: {
        const count = randInt(rand, 10, 500)
        text = 'BEGIN:VCARD\r\nVERSION:3.0\r\n'.repeat(count) + 'FN:x\r\nEND:VCARD\r\n'
        name = `${tag} nested begin ${count}`
        break
      }
      case 8: {
        const count = randInt(rand, 50, 2000)
        let body = ''
        for (let c = 0; c < count; c++) body += `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:n${c}\r\nEND:VCARD\r\n`
        text = body
        name = `${tag} ${count} tiny cards`
        break
      }
      case 9: {
        text = pick(rand, [
          'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:no-end\r\n',
          'END:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:x\r\nEND:VCARD\r\n',
          'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:a\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:b\r\nEND:VCARD\r\n',
          'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:x\r\nEND:VCARD\r\nEND:VCARD\r\n',
        ])
        name = `${tag} broken structure`
        break
      }
      case 10: {
        const length = randInt(rand, 20000, 300000)
        const b64 = repeatTo(pick(rand, ['A', '/', '+', 'QUJD', 'aGVsbG8=']), length)
        const style = randInt(rand, 0, 2)
        if (style === 0) text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:p\r\nPHOTO;ENCODING=b;TYPE=JPEG:${b64}\r\nEND:VCARD\r\n`
        else if (style === 1) text = `BEGIN:VCARD\r\nVERSION:4.0\r\nFN:p\r\nPHOTO:data:image/jpeg;base64,${b64}\r\nEND:VCARD\r\n`
        else text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:p\r\nPHOTO;ENCODING=QUOTED-PRINTABLE:${repeatTo('=41', length)}\r\nEND:VCARD\r\n`
        name = `${tag} photo ${length}`
        break
      }
      case 11: {
        const length = randInt(rand, 50000, 300000)
        const body = repeatTo(pick(rand, ['=41', '=ZZ', '=', '=0D=0A', 'A']), length)
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:q\r\nNOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:${body}\r\nEND:VCARD\r\n`
        name = `${tag} quoted-printable ${length}`
        break
      }
      case 12: {
        const inject = pick(rand, [
          '\r', '\n', '\r\n', '\nX-INJECT:1', '\r\nEND:VCARD', '\\n', '\\r', '\\;', '\\,', '\\\\',
          '\nBEGIN:VCARD\nVERSION:3.0\nFN:evil\nEND:VCARD',
        ])
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${inject}\r\nNOTE:${inject}\r\nTEL:${inject}\r\nADR:${inject}\r\nX-C:${inject}\r\nEND:VCARD\r\n`
        name = `${tag} injection ${JSON.stringify(inject)}`
        break
      }
      case 13:
        text =
          'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:proto\r\n' +
          'X-__proto__:polluted\r\nX-constructor:constructor\r\nX-prototype:prototype\r\n' +
          'X-__proto__;TYPE=__proto__:__proto__\r\n' +
          'item1.TEL:555\r\nitem1.X-ABLabel:__proto__\r\n' +
          '__proto__.TEL:666\r\nconstructor.TEL:777\r\n' +
          'CATEGORIES:__proto__,constructor,prototype\r\n' +
          'N:__proto__;constructor;;;\r\nEND:VCARD\r\n'
        name = `${tag} prototype keys`
        break
      case 14:
        text =
          'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:params\r\n' +
          'TEL;TYPE="a:b";X="c;d":555\r\n' +
          'EMAIL;TYPE=a=b: x@y\r\n' +
          'ADR;TYPE="x;y":a;b;c;d;e;f;g\r\n' +
          'X-Q;A; B ;C=:v\r\n' +
          `TEL;TYPE=${repeatTo('a,', randInt(rand, 100, 5000))}:1\r\n` +
          'END:VCARD\r\n'
        name = `${tag} weird params`
        break
      case 15: {
        const atoms = ['😀', '\uD800', '\uDC00', '\u0000', 'e\u0301', '\u202E', '\uFFFF', 'é', '𝌆']
        let value = ''
        for (let a = 0; a < randInt(rand, 5, 300); a++) value += pick(rand, atoms)
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${value}\r\nNOTE:${value}\r\nEND:VCARD\r\n`
        name = `${tag} unicode`
        break
      }
      case 16: {
        const eol = pick(rand, ['\r', '\n', '\r\n', '\n\r'])
        text = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:x', 'TEL:1', 'END:VCARD'].join(eol) + eol
        name = `${tag} eol ${JSON.stringify(eol)}`
        break
      }
      case 17: {
        const group = pick(rand, ['item1', '__proto__', 'constructor', 'a.b', '.', '..', 'A'.repeat(200), 'x-y'])
        text =
          `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:g\r\n` +
          `${group}.TEL:1\r\n${group}.X-ABLabel:One\r\n` +
          `item1.TEL:2\r\nitem1.TEL:3\r\nitem1.X-ABLabel:Two\r\n` +
          `item9.X-ABLabel:Orphan\r\nEND:VCARD\r\n`
        name = `${tag} groups ${group.slice(0, 10)}`
        break
      }
      case 18: {
        const n = Array.from({ length: randInt(rand, 6, 12) }, () => randValue(rand, 6)).join(';')
        const adr = Array.from({ length: randInt(rand, 7, 12) }, () => randValue(rand, 6)).join(';')
        text = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:components\r\nN:${n}\r\nADR:${adr}\r\nEND:VCARD\r\n`
        name = `${tag} many components`
        break
      }
      case 19: {
        text =
          randChars(rand, randInt(rand, 0, 100)) +
          cardLines(rand).join('\r\n') +
          '\r\n' +
          cardLines(rand).join('\r\n') +
          '\r\n' +
          randChars(rand, randInt(rand, 0, 100))
        name = `${tag} mixed`
        break
      }
      default: {
        // One card with up to a million properties: the "millions of lines"
        // case from the review. Kept to one giant input near the end so the
        // rest of the run stays fast.
        const count = i >= 980 ? 1000000 : randInt(rand, 1000, 5000)
        let body = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:big\r\n'
        for (let line = 0; line < count; line++) body += `X-F${line}:v\r\n`
        body += 'END:VCARD\r\n'
        text = body
        name = `${tag} ${count} lines in one card`
        break
      }
    }

    inputs.push({ name, text })
  }

  return inputs
}

// ---------- one input, parse -> write -> re-parse ----------

function errorText(error) {
  return error && error.stack ? String(error.stack).split('\n')[0] : String(error)
}

function findBareNewlines(text) {
  const hits = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\r' && text[i + 1] !== '\n') hits.push({ index: i, kind: 'bare CR' })
    else if (ch === '\n' && text[i - 1] !== '\r') hits.push({ index: i, kind: 'bare LF' })
    if (hits.length >= 3) break
  }
  return hits
}

function countMarkers(text, marker) {
  let count = 0
  let index = text.indexOf(marker)
  while (index !== -1) {
    count++
    index = text.indexOf(marker, index + marker.length)
  }
  return count
}

function runOne(input) {
  const result = { name: input.name, ms: 0, crash: null, loss: null, injection: null, pollution: null, checkCrash: null }
  const started = performance.now()
  let contacts

  try {
    contacts = parseVCardFile(input.text).contacts
  } catch (error) {
    result.crash = `parse: ${errorText(error)}`
    result.ms = performance.now() - started
    return result
  }

  if (Object.prototype.polluted !== undefined || Object.prototype.constructor !== Object || ({}).polluted !== undefined) {
    result.pollution = 'Object.prototype was modified by parsing'
  }

  try {
    checkVcardText(input.text)
  } catch (error) {
    result.checkCrash = errorText(error)
  }

  for (const version of ['3.0', '4.0']) {
    let serialized
    try {
      serialized = serializeVCardFile(contacts, version)
    } catch (error) {
      result.crash = `write ${version}: ${errorText(error)}`
      break
    }

    const injection = findBareNewlines(serialized)
    if (injection.length && !result.injection) result.injection = { version, hits: injection }

    const begins = countMarkers(serialized, 'BEGIN:VCARD')
    const ends = countMarkers(serialized, 'END:VCARD')
    if (begins !== contacts.length || ends !== contacts.length) {
      if (!result.injection) {
        result.injection = {
          version,
          hits: [{ index: 0, kind: `card markers ${begins}/${ends} vs ${contacts.length} cards` }],
        }
      }
    }

    try {
      const check = checkExportedContacts(contacts, serialized, version)
      const differences = check.differences.filter(({ kind }) => kind !== 'retained-source')
      if (differences.length < check.count) result.retainedSource = true
      if (differences.length && !result.loss) {
        result.loss = {
          version,
          count: differences.length,
          differences: differences.slice(0, 3).map(({ label, expected, actual }) => ({
            label, expected: expected.slice(0, 200), actual: actual.slice(0, 200),
          })),
        }
      }
    } catch (error) {
      result.crash = `export-check ${version}: ${errorText(error)}`
      break
    }

    try {
      const reparsed = parseVCardFile(serialized).contacts
      if (reparsed.length !== contacts.length && !result.loss) {
        result.loss = {
          version,
          count: 1,
          differences: [{ label: 'Card count', expected: String(contacts.length), actual: String(reparsed.length) }],
        }
      }
    } catch (error) {
      result.crash = `re-parse ${version}: ${errorText(error)}`
      break
    }
  }

  result.ms = performance.now() - started
  return result
}

// ---------- worker ----------

if (!isMainThread) {
  const inputs = buildInputs()
  const startIndex = Number.isFinite(workerData?.startIndex) ? workerData.startIndex : 0
  // cozy-vcard prints a warning line for cards it dislikes; keep the report clean.
  const realLog = console.log
  const realError = console.error
  console.log = () => {}
  console.error = () => {}
  for (let i = startIndex; i < inputs.length; i++) {
    parentPort.postMessage({ type: 'start', index: i })
    parentPort.postMessage({ type: 'done', index: i, ...runOne(inputs[i]) })
  }
  console.log = realLog
  console.error = realError
  process.exit(0)
}

// ---------- main ----------

const inputs = buildInputs()
const results = new Array(TOTAL)
let nextIndex = 0
let current = -1
let hangIndex = -1
let timer = null
let worker = null
let finished = false

function finish() {
  if (finished) return
  finished = true
  report()
}

function spawnWorker(from) {
  if (finished) return
  if (from >= TOTAL) return finish()
  nextIndex = from
  current = -1
  worker = new Worker(new URL(import.meta.url), { workerData: { seed: SEED, startIndex: from } })

  worker.on('message', (message) => {
    if (message.type === 'start') {
      current = message.index
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        hangIndex = message.index
        results[message.index] = { name: inputs[message.index].name, ms: LIMIT_MS, hang: true }
        timer = null
        try {
          worker.terminate()
        } catch {
          spawnWorker(hangIndex + 1)
        }
      }, LIMIT_MS)
    } else if (message.type === 'done') {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      results[message.index] = message
      current = -1
      nextIndex = message.index + 1
    }
  })

  worker.on('error', (error) => {
    if (finished) return
    const index = current >= 0 ? current : from
    results[index] = { name: inputs[index].name, ms: 0, crash: `worker: ${errorText(error)}` }
  })

  worker.on('exit', () => {
    if (finished) return
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (hangIndex >= 0) {
      const from = hangIndex + 1
      hangIndex = -1
      spawnWorker(from)
      return
    }
    if (current >= 0) {
      const index = current
      if (!results[index]) results[index] = { name: inputs[index].name, ms: 0, crash: 'worker exited while running this input' }
      spawnWorker(index + 1)
      return
    }
    if (nextIndex >= TOTAL) finish()
    else spawnWorker(nextIndex)
  })
}

function report() {
  const crashes = []
  const hangs = []
  const losses = []
  const injections = []
  const pollutions = []
  const checkCrashes = []
  const slow = []
  let retainedSources = 0

  for (let i = 0; i < TOTAL; i++) {
    const result = results[i]
    if (!result) {
      crashes.push({ index: i, name: inputs[i].name, detail: 'no result (runner lost this input)' })
      continue
    }
    if (result.hang) hangs.push({ index: i, name: result.name })
    if (result.crash) crashes.push({ index: i, name: result.name, detail: result.crash })
    if (result.loss) losses.push({ index: i, name: result.name, detail: result.loss })
    if (result.retainedSource) retainedSources++
    if (result.injection) injections.push({ index: i, name: result.name, detail: result.injection })
    if (result.pollution) pollutions.push({ index: i, name: result.name, detail: result.pollution })
    if (result.checkCrash) checkCrashes.push({ index: i, name: result.name, detail: result.checkCrash })
    if (result.ms >= 1000 && !result.hang) slow.push({ index: i, name: result.name, ms: Math.round(result.ms) })
  }

  const maxMs = results.reduce((max, result) => (result && result.ms > max ? result.ms : max), 0)

  console.log(`fuzz-parser: ${TOTAL} inputs, seed ${SEED.toString(16)}, slowest ${Math.round(maxMs)} ms`)
  console.log('')

  function section(title, list, limit = 12) {
    console.log(`${title}: ${list.length}`)
    for (const entry of list.slice(0, limit)) {
      const detail = entry.detail === undefined ? '' : ` — ${JSON.stringify(entry.detail)}`
      console.log(`  [${entry.index}] ${entry.name}${detail}`)
    }
    if (list.length > limit) console.log(`  … ${list.length - limit} more`)
    console.log('')
  }

  section('crashes', crashes)
  section('hangs / over 2 s', hangs)
  section('slow (1–2 s)', slow)
  console.log('source retained with export warnings: ' + retainedSources)
  section('data loss / changed export', losses, 40)
  section('output injection', injections)
  section('prototype pollution', pollutions)
  section('checkVcardText threw', checkCrashes)

  const problems = crashes.length + hangs.length + losses.length + injections.length + pollutions.length + checkCrashes.length
  console.log(problems === 0 ? 'RESULT: clean' : `RESULT: ${problems} input(s) with findings`)
  process.exitCode = problems === 0 ? 0 : 1
}

spawnWorker(0)
