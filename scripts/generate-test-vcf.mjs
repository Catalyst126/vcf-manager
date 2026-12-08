#!/usr/bin/env node
// Generates a deterministic 5,000-contact .vcf for UI and performance testing.
// Names are distinct so duplicate detection stays out of its O(n^2) bucket path;
// every 250th card carries a 1x1 PNG to exercise the photo path.
//
// Run: node scripts/generate-test-vcf.mjs [count] [outPath]
// Default: 5000 contacts -> examples/test-5000.vcf

import { writeFileSync } from 'node:fs'
import { parseVCardFile } from '../src/lib/vcard-parser.js'

const COUNT = Number(process.argv[2]) || 5000
const OUT = process.argv[3] || 'examples/test-5000.vcf'
const SEED = 0x5eed

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = mulberry32(SEED)
const pick = (list) => list[Math.floor(rand() * list.length)]

const FIRST = ['Ada', 'Ben', 'Chiara', 'Dmitri', 'Elena', 'Farid', 'Grace', 'Hugo', 'Ines', 'Jonas',
  'Kira', 'Liam', 'Maya', 'Noor', 'Oscar', 'Priya', 'Quinn', 'Rosa', 'Sam', 'Tara',
  'Uma', 'Viktor', 'Wen', 'Xena', 'Yusuf', 'Zoe', 'Aiko', 'Boris', 'Carla', 'Dario',
  'Ebru', 'Finn', 'Gita', 'Hana', 'Ivan', 'Jade', 'Kofi', 'Lena', 'Mateo', 'Nadia',
  'Omar', 'Pia', 'Ravi', 'Sofia', 'Tomas', 'Ursula', 'Vera', 'Wim', 'Yara', 'Zane']
const LAST = ['Abbott', 'Baker', 'Costa', 'Duarte', 'Eriksen', 'Fischer', 'Gomez', 'Haddad', 'Ito',
  'Jensen', 'Khan', 'Larsen', 'Moreau', 'Novak', 'Okafor', 'Pereira', 'Quist', 'Rossi',
  'Silva', 'Tanaka', 'Ueda', 'Vargas', 'Weber', 'Xu', 'Yilmaz', 'Zhang', 'Alvarez',
  'Bianchi', 'Chen', 'Dubois', 'Evans', 'Ferrari', 'Garcia', 'Horvat', 'Ibrahim',
  'Jovanovic', 'Kowalski', 'Lopez', 'Meyer', 'Nielsen', 'Olsen', 'Petrov', 'Rahman',
  'Santos', 'Tremblay', 'Umarov', 'Visser', 'Wagner', 'Yamamoto', 'Zimmer']
const ORGS = ['Northwind', 'Contoso', 'Fabrikam', 'Initech', 'Umbrella', 'Globex', 'Acme', 'Soylent']
const GROUPS = ['Work', 'Family', 'Friends', 'Clients', 'Vendors']
const NOTE = 'Generated contact for performance testing. Safe to delete.'

// 1x1 PNG with no metadata.
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const lines = []
for (let i = 0; i < COUNT; i++) {
  const first = FIRST[i % FIRST.length]
  const last = LAST[Math.floor(i / FIRST.length) % LAST.length]
  const fn = `${first} ${last} ${i}`
  const n = `${last};${first};;;`
  const area = 200 + (i % 800)
  // Use the NANPA fictional range 555-0100 through 555-0199.
  const phoneSlot = Math.floor(i / 800) % 50
  const cell = `+1 ${area} 555 0${100 + phoneSlot}`
  const work = `+1 ${area} 555 0${150 + phoneSlot}`

  lines.push('BEGIN:VCARD', 'VERSION:3.0', `UID:test-contact-${i}`, `FN:${fn}`, `N:${n}`)
  if (i % 3 === 0) lines.push(`ORG:${pick(ORGS)}`)
  if (i % 4 === 0) lines.push(`TITLE:Engineer ${i % 7}`)
  lines.push(`TEL;TYPE=CELL:${cell}`)
  if (i % 2 === 0) lines.push(`TEL;TYPE=WORK:${work}`)
  if (i % 5 !== 0) lines.push(`EMAIL;TYPE=INTERNET:${first}.${last}.${i}@example.com`.toLowerCase())
  if (i % 6 === 0) lines.push(`ADR;TYPE=HOME:;;${100 + (i % 900)} Test Street;Testville;CA;00000;US`)
  if (i % 5 === 0) lines.push(`CATEGORIES:${pick(GROUPS)}`)
  if (i % 10 === 0) lines.push(`NOTE:${NOTE}`)
  if (i % 250 === 0) lines.push(`PHOTO;ENCODING=b;TYPE=PNG:${PNG_1PX}`)
  lines.push('END:VCARD')
}

const text = lines.join('\r\n') + '\r\n'
writeFileSync(OUT, text, 'utf8')

const { contacts } = parseVCardFile(text)
if (contacts.length !== COUNT) throw new Error(`self-check failed: parsed ${contacts.length} of ${COUNT}`)
if (contacts.some((contact) => !contact.fn)) throw new Error('self-check failed: a card has no FN')

console.log(`${OUT}: ${COUNT} contacts, ${(text.length / 1024).toFixed(0)} KiB, parses to ${contacts.length}`)
