#!/usr/bin/env node
// Round-trip proof for the bundled example files: parse -> write -> parse.
//
// For every examples/*.vcf, in both 3.0 and 4.0 output:
//   - the app's own export check (export-check.js) must report 0 differences;
//   - a contact whose source version equals the target version must be
//     isIdentical() after the round trip;
//   - the written text must stay inside the wire rules: CRLF only, no lone
//     CR/LF, max 75 octets per physical line (folded on code-point boundaries).
// Cross-version changes the writer is supposed to make (PREF spelling,
// INTERNET, photo syntax) are listed as "~" and do not count as failures.
//
// Source cards are also compared with the number of BEGIN:VCARD lines. That is
// separate from the round trip (a card lost during the first parse is stable
// afterwards) and is reported as a warning; see AUDIT.md COR-1.
//
// Run: node scripts/verify-vcard-roundtrip.mjs
// Exit code 1 when a round-trip or wire-format difference is found.

import { readFileSync, readdirSync } from 'node:fs'
import { parseVCardFile } from '../src/lib/vcard-parser.js'
import { serializeVCardFile } from '../src/lib/vcard-writer.js'
import { checkExportedContacts } from '../src/lib/export-check.js'
import { diffContacts } from '../src/lib/compare.js'
import { isIdentical } from '../src/lib/duplicates.js'

const EXAMPLES = new URL('../examples/', import.meta.url)
const VERSIONS = ['3.0', '4.0']
const MAX_OCTETS = 75

// broken.vcf is intentionally invalid; cozy-vcard complains about it on stderr.
console.error = () => {}

let problems = 0
let comparisons = 0

function clip(value, limit = 160) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function beginCount(text) {
  return (text.replace(/^\uFEFF/, '').match(/^BEGIN:VCARD[ \t]*$/gim) ?? []).length
}

function wireProblems(text) {
  const out = []
  if (/(^|[^\r])\n/.test(text) || /\r(?!\n)/.test(text)) out.push('bare LF or lone CR')
  for (const line of text.split('\r\n').filter(Boolean)) {
    const octets = Buffer.byteLength(line, 'utf8')
    if (octets > MAX_OCTETS) {
      out.push(`${octets}-octet line: ${clip(line, 40)}`)
      break
    }
  }
  return out
}

function printRows(prefix, rows) {
  for (const row of rows) {
    console.log(`  ${prefix} ${row.label}`)
    console.log(`        before: ${clip(row.a)}`)
    console.log(`        after : ${clip(row.b)}`)
  }
}

const files = readdirSync(EXAMPLES)
  .filter((name) => name.endsWith('.vcf'))
  .sort()

for (const name of files) {
  const source = readFileSync(new URL(name, EXAMPLES), 'utf8')
  const contacts = parseVCardFile(source).contacts
  const sourceCards = beginCount(source)

  console.log(`\n${name}: ${contacts.length} card(s) parsed, ${sourceCards} BEGIN:VCARD line(s) in source`)
  if (sourceCards !== contacts.length) {
    console.log(`  ! source: ${sourceCards - contacts.length} BEGIN:VCARD block(s) not parsed (AUDIT.md COR-1)`)
  }

  for (const version of VERSIONS) {
    comparisons++
    const text = serializeVCardFile(contacts, version)
    const reparsed = parseVCardFile(text).contacts
    const exported = checkExportedContacts(contacts, text, version)
    const failures = []

    if (reparsed.length !== contacts.length) {
      failures.push(`card count ${contacts.length} -> ${reparsed.length}`)
    }
    if (exported.count > 0) {
      failures.push(`export check ${exported.count} difference(s)`)
    }
    const wire = wireProblems(text)
    if (wire.length) failures.push(`wire: ${wire.join('; ')}`)

    let sameVersionCount = 0
    const converted = []
    const broken = []
    const shared = Math.min(contacts.length, reparsed.length)
    for (let i = 0; i < shared; i++) {
      const before = { ...contacts[i], sourceVersion: version }
      const after = { ...reparsed[i], sourceVersion: version }
      if (isIdentical(before, after)) continue
      const rows = diffContacts(before, after).filter((row) => !row.same)
      const label = `card ${i + 1} "${clip(before.fn, 60)}"`
      if (contacts[i].sourceVersion === version) {
        sameVersionCount++
        broken.push({ label, rows })
      } else {
        converted.push({ label, rows })
      }
    }
    if (broken.length) {
      failures.push(`${broken.length} same-version card(s) changed`)
    }

    const state = failures.length ? '✗ FAIL' : '✓ OK'
    console.log(
      `  ${version}: ${state} — cards ${contacts.length}->${reparsed.length}, export check ${exported.count}, ` +
        `same-version identity ${sameVersionCount} change(s)`
    )

    for (const difference of exported.differences) {
      console.log(`  ✗ ${difference.label}: expected ${clip(difference.expected)}, got ${clip(difference.actual)}`)
    }
    for (const failure of failures) console.log(`  ✗ ${failure}`)
    for (const entry of broken) printRows('✗', entry.rows)
    for (const entry of converted) printRows('~', entry.rows)

    problems += failures.length
  }
}

console.log(
  `\n${problems === 0 ? 'PASS' : 'FAIL'}: ${comparisons} round trip(s) over ${files.length} example file(s), ` +
    `${problems} difference(s)`
)
process.exitCode = problems === 0 ? 0 : 1
