import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { inspectVcardBytes } from '../src/lib/vcard-check.js'
import { parseCategoriesLine, parsePhotoLine, parseVCardFile } from '../src/lib/vcard-parser.js'
import { serializeVCardFile } from '../src/lib/vcard-writer.js'
import { checkExportedContacts } from '../src/lib/export-check.js'

const fixture = (name) => readFileSync(new URL(`fixtures/${name}.vcf`, import.meta.url), 'utf8')
const segments = (text) => text.replace(/\r\n[ \t]/g, '').trimEnd().split('\r\n')
const hasLine = (lines, line) => assert.ok(lines.includes(line), `Missing export line: ${line}`)

const imported = parseVCardFile(fixture('vcard21'))
const [legacy, reference] = imported.contacts
assert.equal(legacy.fn, 'José Example')
assert.deepEqual(legacy.n, { family: 'Example;West', given: 'José', additional: 'A;B', prefix: '', suffix: 'Jr., PhD' })
assert.equal(legacy.note, 'Line one\nLine two with spaces')
assert.equal(legacy.adr[0].street, '42, West; Apt 2')
assert.equal(legacy.adr[0].city, 'Québec')
assert.equal(legacy.tel[0].type, 'home, voice, pref')
assert.equal(legacy.tel[0].label, 'Studio')
assert.equal(legacy.email[0].type, 'internet, work')
assert.equal(legacy.custom.find((item) => item.key === 'X-VENDOR').value, '  A,B;C\\q  ')
assert.equal(parsePhotoLine(legacy.unknownLines.find((line) => line.startsWith('PHOTO'))).value, '/9j/4AAQSkZJRg==')
assert.ok(legacy.unknownLines.includes('item2.LOGO;PNG;ENCODING=BASE64:aGVsbG8='))
assert.ok(legacy.unknownLines.includes('X-BINARY;ENCODING=BASE64:AAEC/w=='))
assert.deepEqual(parseCategoriesLine(legacy.unknownLines.find((line) => line.startsWith('CATEGORIES'))), ['Research, Design', 'Friends'])
assert.equal(reference.fn, 'Reference')
assert.equal(parsePhotoLine(reference.unknownLines.find((line) => line.startsWith('PHOTO'))).value,
  'https://example.test/reference.gif;v=2')
assert.deepEqual(imported.warnings, [])
assert.equal(inspectVcardBytes(Buffer.from(fixture('vcard21'))).check.issues.length, 0)

const bytes = Buffer.from(fixture('vcard21-bytes').replace('€', '\x80').replace('UTF8_MARKER', Buffer.from('東京').toString('latin1')), 'latin1')
const byteImport = inspectVcardBytes(bytes)
const [legacyBytes] = byteImport.contacts
assert.equal(legacyBytes.fn, 'André €')
assert.equal(legacyBytes.n.family, 'André')
assert.equal(legacyBytes.title, '東京')
assert.equal(legacyBytes.custom[0].value, 'テスト')
assert.ok(legacyBytes.unknownLines.includes('UID:référence'))
assert.deepEqual(byteImport.warnings, [])
const ambiguousBytes = inspectVcardBytes(Buffer.from('BEGIN:VCARD\nVERSION:2.1\nFN;CHARSET=windows-1252:Ã©\nN:Example;;;;\nEND:VCARD\n', 'latin1'))
assert.equal(ambiguousBytes.contacts[0].fn, 'Ã©')
const undecodable = inspectVcardBytes(Buffer.from('BEGIN:VCARD\nVERSION:2.1\nFN:Bytes\nN:Bytes;;;;\nNOTE:café\nEND:VCARD\n', 'latin1'))
assert.match(undecodable.warnings.join('\n'), /Bytes.*NOTE.*UTF-8/i)
assert.ok(undecodable.contacts[0].unknownLines.includes('NOTE;ENCODING=QUOTED-PRINTABLE:caf=E9'))

const damaged = parseVCardFile(fixture('vcard21-damaged'))
assert.equal(damaged.contacts[0].tel[0].value, '5550101')
for (const [property, reason] of [['NOTE', 'quoted-printable'], ['TITLE', 'charset'], ['X-ODD', 'encoding'], ['X-BAD', 'UTF-8'], ['PHOTO', 'base64']]) {
  assert.match(damaged.warnings.join('\n'), new RegExp(`Contact 1.*Recovered.*${property}.*${reason}`, 'i'))
}
assert.ok(damaged.contacts[0].unknownLines.includes('NOTE;QUOTED-PRINTABLE:truncated='))
assert.ok(damaged.contacts[0].unknownLines.includes('TITLE;CHARSET=not-a-charset;QUOTED-PRINTABLE:=E9'))
assert.ok(!damaged.warnings.some((warning) => warning.includes('LABEL')))
const damagedLong = 'NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:' + '=ZZ'.repeat(100)
const damagedFold = parseVCardFile('BEGIN:VCARD\nVERSION:2.1\nFN:Fold\nN:Fold;;;;\n' + damagedLong + '\nEND:VCARD')

for (const version of ['3.0', '4.0']) {
  const output = serializeVCardFile(imported.contacts, version)
  const lines = segments(output)
  hasLine(lines, 'FN:José Example')
  hasLine(lines, 'N:Example\\;West;José;A\\;B;;Jr.\\, PhD')
  hasLine(lines, 'ORG:Example\\;Group;;Research')
  hasLine(lines, 'ADR;TYPE=HOME,POSTAL:;;42\\, West\\; Apt 2;Québec;;;CA')
  hasLine(lines, 'NOTE:Line one\\nLine two with spaces')
  hasLine(lines, 'NOTE:')
  hasLine(lines, 'item1.X-VENDOR;VALUE=text;X-REF="a:b":  A\\,B\\;C\\\\q  ')
  hasLine(lines, 'item2.X-LOGO-NAME:Badge')
  hasLine(lines, 'CATEGORIES:Research\\, Design,Friends')
  hasLine(lines, 'X-LEGACY;X-P="keep:;this":a\\,b')
  hasLine(lines, 'X-HEADERS;X-PATH="C:\\\\People\\\\Names";X-EMPTY=:value')
  hasLine(lines, 'SOUND:John')
  hasLine(lines, version === '3.0' ? 'SOUND;TYPE=WAVE;ENCODING=b:AP8=' : 'SOUND:data:audio/wav;base64,AP8=')
  hasLine(lines, 'X-OPAQUE;VALUE=uri:https://example.test/a;b,c')
  hasLine(lines, version === '3.0'
    ? 'PHOTO;TYPE=JPEG;ENCODING=b:/9j/4AAQSkZJRg=='
    : 'PHOTO:data:image/jpeg;base64,/9j/4AAQSkZJRg==')
  hasLine(lines, version === '3.0'
    ? 'item2.LOGO;TYPE=PNG;ENCODING=b:aGVsbG8='
    : 'item2.LOGO:data:image/png;base64,aGVsbG8=')
  hasLine(lines, version === '3.0' ? 'X-BINARY;ENCODING=b:AAEC/w==' : 'X-BINARY;VALUE=uri:data:application/octet-stream;base64,AAEC/w==')
  hasLine(lines, version === '3.0' ? 'PHOTO;TYPE=GIF;VALUE=uri:https://example.test/reference.gif;v=2' : 'PHOTO;MEDIATYPE=image/gif:https://example.test/reference.gif;v=2')
  const limitations = checkExportedContacts(imported.contacts, output, version).differences
  assert.equal(limitations.length, version === '4.0' ? 1 : 0)
  if (version === '4.0') assert.match(limitations[0].label, /Contact 1.*SOUND/)

  const byteLines = segments(serializeVCardFile([legacyBytes], version))
  for (const expected of ['FN:André €', 'N:André;;;;', 'TITLE:東京', 'X-JAPANESE:テスト', 'UID:référence']) hasLine(byteLines, expected)
  const damagedOutput = serializeVCardFile(damaged.contacts, version)
  const damagedLines = segments(damagedOutput)
  hasLine(damagedLines, 'TITLE;CHARSET=not-a-charset;QUOTED-PRINTABLE:=E9')
  hasLine(damagedLines, 'X-ODD;ENCODING=X-UNKNOWN:opaque')
  const exportIssues = checkExportedContacts(damaged.contacts, damagedOutput, version).differences
  assert.ok(exportIssues.some(({ label, actual }) => /Contact 1.*TITLE/.test(label) && /preserved/i.test(actual)))
  assert.ok(exportIssues.every(({ kind }) => kind === 'retained-source'))
  assert.equal(exportIssues.some(({ label }) => /LABEL/.test(label)), version === '4.0')
  const retained = serializeVCardFile(damagedFold.contacts, version)
  hasLine(segments(retained), damagedLong)
  assert.ok(parseVCardFile(retained).contacts[0].unknownLines.includes(damagedLong))
}

const embedded = parseVCardFile([
  'BEGIN:VCARD', 'VERSION:2.1', 'FN:Owner', 'N:Owner;;;;',
  'AGENT:', 'BEGIN:VCARD', 'VERSION:2.1', 'N:Assistant;Alex;;;', 'TEL;WORK:5550102', 'END:VCARD',
  'NOTE:Owner only', 'END:VCARD',
].join('\r\n'))
assert.equal(embedded.contacts.length, 1)
assert.equal(embedded.contacts[0].note, 'Owner only')
const agent = 'AGENT:BEGIN:VCARD\\nVERSION:2.1\\nN:Assistant\\;Alex\\;\\;\\;\\nTEL\\;WORK:5550102\\nEND:VCARD\\n'
assert.ok(embedded.contacts[0].unknownLines.includes(agent))
for (const version of ['3.0', '4.0']) {
  const output = serializeVCardFile(embedded.contacts, version)
  hasLine(segments(output), agent)
  assert.ok(checkExportedContacts(embedded.contacts, output, version).differences.some(({ label }) => /Owner.*AGENT/.test(label)))
}

console.log('vCard 2.1 source, parsed values, warnings, and export wire checks passed')
