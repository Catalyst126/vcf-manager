# vCard Manager architecture

This document describes the contact data model, module boundaries, design
decisions, and test coverage. Read it before changing `src/lib/`.

## What this is

A Vite + Svelte 5 single-page app for viewing, editing, and moving contacts
between vCard (`.vcf`) files, entirely client-side. After installing
dependencies, you can build and serve the app locally without internet
access. Contact files stay in the browser.

Per-version notes live in `CHANGELOG.md`; future version notes go into
`CHANGELOG.md` only, never into `README.md`.

## Tech stack

- **Svelte 5**, written in the classic `export let` / `$:` / `on:click` style
  throughout — not runes (`$state`/`$props`). This was a deliberate choice:
  runes need module-scope reactive state to live in `.svelte.js` files, and
  the classic `svelte/store` API (`writable`, `derived`, `get`) works in
  plain `.js` files and — importantly — in plain Node scripts with no DOM.
  That's what makes `scripts/verify-core-logic.mjs` possible (see below).
- **Vite** for dev/build, no SvelteKit — this is a single-page app, not a
  multi-route site, so there's no `+page.js`/routing layer to speak of.
  `src/routes/index.svelte` is just where the top-level layout component
  lives, matching the file layout the project spec suggested.
- **Local vCard parser and writer** for import and export. Both run in the
  browser and in the Node verification scripts.
- **SortableJS** for the drag gesture only, not for the actual data mutation
  — see "Deviations from the spec".
- **VirtualList.svelte** renders the contact list with variable-height rows
  and uses the browser's `ResizeObserver` to measure them.

## The data model

Everything in the app operates on one internal contact shape, produced by
`src/lib/vcard-parser.js` and consumed by every component and by
`src/lib/vcard-writer.js`. If you're adding a feature, this is the shape to
work with — don't reach into raw vCard text anywhere except inside the
parser, the writer, and the two read-only check modules (`vcard-check.js`
and `export-check.js`, which inspect text but never build or change a
contact):

```js
{
  id: 'c-...',              // stable, unique within the app's lifetime
  sourceVersion: '2.1' | '3.0' | '4.0' | 'unknown',
  edited: true | undefined, // set once the contact has been through the editor

  fn: 'Jane Doe',
  n: { family, given, additional, prefix, suffix },  // all strings
  org: '', title: '', nickname: '', note: '',

  tel:   [{ id, value, type, label? }],   // type is a free-text string like "cell, pref";
  email: [{ id, value, type, label? }],   // label? comes from an Apple-style
  url:   [{ id, value, type, label? }],   // itemN.X-ABLabel line
  adr:   [{ id, type, poBox, ext, street, city, region, postalCode, country, display, label? }],
  custom: [{ id, key, value, group? }],   // X- fields, key includes the "X-" prefix;
                                          // group? is the itemN prefix, kept so an
                                          // unmodeled grouped property stays linked
                                          // to its X-ABLabel on export

  unknownLines: ['BDAY:1990-01-01', 'PHOTO;ENCODING=b;TYPE=JPEG:...', ...],
  // ^ verbatim lines for any property the app doesn't model. Exists purely
  // so export never silently drops data. Never edited as generic fields —
  // only visible via "Show original source" (plus the purpose-built Birthday
  // and Photo views) and passed straight through by the writer. See
  // "Deviations from the spec" #3.
  // CATEGORIES lives here too: categories.js reads and rewrites those lines
  // through parser/writer helpers, but the contact shape stays unchanged.
  // BDAY and PHOTO do the same through media-fields.js.

  raw: 'BEGIN:VCARD\n...\nEND:VCARD', // the ORIGINAL block, unfolded but
  // otherwise untouched, captured once at parse time and never rewritten.
  // This is what "Show original source" displays. It intentionally goes
  // stale relative to the live fields once a contact is edited — the UI
  // labels it "(pre-edit)" in that case rather than pretending it's live.
}
```

A "file" object (what lives in the `files` store) is:

```js
{ id: 'f-...', name: 'contacts.vcf', size: 1234, contacts: [...], warnings: [...], versionsSeen: ['3.0'],
  check: { cards, versions, issues, totals, issueCount, kindGroups },  // import report
  revision: 42, savedRevision: 42 }  // see "Saved state" below
```

`check` is the read-only report `vcard-check.js` produced from the raw text
at load time. Files created in the app (`createNewFile`,
`createFileFromContacts`) have no `check` field; the panel tolerates that,
and undo/redo snapshots restore the object exactly as it was.

New/empty files (from "New file") have the same shape with `contacts: []`.

## Module map

```
src/
  lib/
    vcard-parser.js   Text -> internal contact model. See "Parser" below.
    vcard-writer.js   Internal contact model -> vCard 3.0 (default) or 4.0
                       text. See "Writer" below.
    analysis.js       Sends analysis requests to the local Web Worker.
    analysis.worker.js  Runs import, export checks, duplicate scans,
                       comparisons, and thumbnail generation off the UI thread.
    vcard-check.js     Read-only import checks: BOM-based byte decoding,
                       structural scan of raw text (missing VERSION/FN/N,
                       unknown versions, stray BEGIN/END, QUOTED-PRINTABLE or
                       CHARSET in 4.0, duplicate UIDs, replacement characters,
                       KIND:group), and the 100-issue dialog summary. Never
                       changes a contact and never throws.
    file-state.js     The single source of truth: open files, active file,
                       layout mode, selection, and every mutation (copy,
                       move, batch ops, edit, create, close, cleaned-file
                       creation). Also owns the revision/savedRevision tokens,
                       isDirty/dirtyFiles, the close-with-unsaved-changes
                       flow, and the shared `commit()` that records one
                       snapshot before every mutation. No DOM dependency —
                       everything here is Node-testable.
    history.js        Undo/redo stack with a 50-step limit and a retained-byte budget:
                       push/undo/redo/canUndo/canRedo/labels/clear, plus
                       historyInfo for the toolbar and historyShortcut for
                       the keyboard. No store or DOM access.
    contact-identity.js  Pure "is this the same person?" rules: UID extraction,
                       email/phone/name normalization, matchContacts(),
                       buildContactIndex(), findMatch(). Shared by compare and
                       by file-state's missing-UID checks, so there is only one
                       definition of a match in the app.
    compare.js        Pure comparison logic: compareForCleanup() for the
                       cleanup workflow, and compareTwoFiles()/diffContacts()
                       for contact-level comparison. No store access.
    duplicates.js     Pure duplicate logic for one file: connected-group
                       finding via the shared matchContacts rules, conflict
                       detection, and merge building. No store access.
    categories.js     Pure group logic over CATEGORIES lines in unknownLines:
                       get/set, case-insensitive dedupe, add/remove/replace,
                       and per-file group counts. Raw syntax stays in the
                       parser/writer.
    media-fields.js   Pure birthday/photo logic over BDAY/PHOTO lines in
                       unknownLines: all accepted date forms (including the
                       1604 no-year placeholder), validation, JPEG/PNG/GIF/
                       WebP byte sniffing, base64/data-URI decoding, byte and
                       pixel limits, and canonical write/remove helpers.
                       Raw syntax stays in the parser/writer.
    vendor-fields.js  Pure X- field logic: confident vendor-prefix detection,
                       scanning into vendor -> property -> line/contact/sample
                       counts, selection summaries, removal of ticked fields,
                       and stripping a group prefix used by just one line.
                       A Map is used for every content-keyed structure, so a
                       property named __proto__ is ordinary data. Raw line
                       splitting comes from the parser helpers.
    vendor-convert.js Pure Apple vendor-field -> standard field conversion:
                       X-ABLabel -> TYPE, 1604 birthday -> no year, Anniversary
                       X-ABDATE -> ANNIVERSARY, plus preview/skip/no-equivalent
                       reporting. Works on copies; raw syntax stays in the
                       parser/writer. Every content-keyed structure is a Map
                       or Set.
    phone-normalize.js  Pure phone cleanup/conversion: separator cleaning,
                       trunk-prefix -> +code conversion, NANP rules, extension/
                       pause/service/short-number skip rules, and the
                       plan/preview helpers shared by the dialog and the store.
    data/country-calling-codes.js  Offline ISO -> calling code + trunk table.
                       A null trunk means "not sure", so national numbers are
                       never converted for that country.
    settings.js       localStorage-backed settings (currently just dragAction).
    download.js       The one DOM-touching helper split out of file-state.js:
                       triggers a browser file-save via a throwaway <a download>.
    export-file.js    The one export path: build a plan (serialize + check),
                       start the download, and mark the file exported (full
                       export only). Shared by the panel buttons and the close
                       dialog. When the check finds a difference the download
                       pauses and the plan is handed to the caller's
                       onDifferences callback instead.
    export-check.js    Pure export verification: re-parses the text the writer
                       produced and compares it with the source contacts using
                       the app's own parser and isIdentical() rules. Version
                       differences the writer is supposed to make are
                       canonicalized on both sides. Also owns the 50-row
                       dialog summary. No store or DOM access.
    export-selected.js  Pure selected-export helpers: file-order subset by
                       selection id, the safe "<base> (selected N).vcf" name,
                       and the shared plan used by the button and the action.
    id.js             Shared id generator.
  components/
    Toolbar.svelte      Open/New-file buttons, file chips (dirty dot), layout
                        toggle, Undo/Redo buttons with action tooltips, and
                        the settings gear.
    Settings.svelte     Drag-action popover.
    DropConfirm.svelte  "Ask each time" confirmation modal (handles 1 or N contacts).
    CloseConfirm.svelte "This file has unsaved changes" modal: export first,
                        close without saving, or cancel.
    BatchEditModal.svelte  Set one field across every selected contact.
    GroupEditModal.svelte  Add/remove/replace groups across a selection, with
                         per-group counts and a replace-all confirmation.
    DuplicatesModal.svelte  Find duplicates in one file, choose which contact
                         to keep, resolve field conflicts, merge or delete
                         copies, and bulk-merge identical groups.
    CompareModal.svelte Tabbed dialog: "Clean up" (pick a target + reference
                        files, preview keep/remove counts, create a cleaned
                        copy) and "Compare contacts".
    ContactCompare.svelte  Two-file contact comparison: matched pairs, only-A,
                        only-B, filter, expandable rows. Read-only.
    ContactDiff.svelte  Field-by-field diff table for one pair (or one contact
                        against a missing side).
    RemoveFieldsModal.svelte  Bulk photo/birthday removal window: unticked by
                        default, selected/all scope, live affected count, and
                        one confirmed store call.
    VendorCleanupModal.svelte  Bulk vendor-field window: X- fields grouped by
                        vendor with line/contact counts and samples, unticked
                        by default, selected/all scope, optional unused-prefix
                        removal, and one confirmed store call.
    VendorConvertModal.svelte  Vendor-conversion window: selected/all scope, one
                        checkbox per rule with its counts, before/after preview,
                        skipped groups, no-equivalent list, and one confirmed
                        store call. Presentation only.
    PhoneNormalizeModal.svelte  Bulk phone window: selected/all scope, separator
                        cleaning and/or +country conversion, filtered country
                        picker, before/after preview, skipped groups, and one
                        confirmed store call.
    FilePanel.svelte    Per-file list: text + group filters, selection bar,
                         full (3.0/4.0) and selected-only export menus,
                         file-actions menu (including Check file…), group
                         operations, and the SortableJS instance (drag source
                         + drop target).
    VirtualList.svelte  Scroll container and measured row layout. Mounts
                        rows near the viewport when the filtered list has
                        more than 200 contacts.
    FileCheckModal.svelte  Read-only import report: card/version counts,
                         errors/warnings/information, line numbers, and the
                         100-issue cap.
    ExportCheckModal.svelte  Pre-download warning: lists at most 50 field
                         differences and offers Download anyway or Cancel.
    ContactRow.svelte   One contact: checkbox, drag handle, group badges,
                         expand/collapse, read-only detail grid OR
                         <ContactEditor>, raw-source toggle. Expands photos
                         into a Blob URL only while open, and revokes it on
                         collapse/destroy.
    ContactEditor.svelte  The contact edit form. Owns its own draft (a
                           structuredClone of the contact) until Save. Also
                           owns the birthday/photo controls: validation, the
                           No year flag, canvas resize + JPEG encode, and
                           removal buttons that take effect on Save.
  routes/
    index.svelte      Top-level layout: Toolbar + DropConfirm + CloseConfirm +
                       either one FilePanel (tabs mode) or N side-by-side
                       FilePanels; owns the beforeunload guard.
scripts/
  verify-core-logic.mjs  Regression check for everything in src/lib. Run via
                          `npm run verify`. No DOM, no Svelte compiler needed
                          — plain Node against the store/parser/writer.
```

## Test fixtures

The files in [examples/](examples/) contain synthetic contacts. Some phone values are intentionally invalid. Keep personal exports and backups outside the repository.

| Fixture | Coverage |
| --- | --- |
| [sample.vcf](examples/sample.vcf) | Mixed vCard 2.1, 3.0, and 4.0 cards, including a card with a UID. |
| [no-uid.vcf](examples/no-uid.vcf) | Three contacts without UIDs for testing missing-UID repair. |
| [compare-alpha.vcf](examples/compare-alpha.vcf), [compare-beta.vcf](examples/compare-beta.vcf), [compare-gamma.vcf](examples/compare-gamma.vcf) | Alpha contains original contacts and two contacts from each reference file. Use the trio for cleanup and any pair for contact comparison. |
| [groups.vcf](examples/groups.vcf) | Ungrouped contacts, single and multiple categories, escaped commas, a property prefix, case variants, and repeated `CATEGORIES` lines. |
| [duplicates.vcf](examples/duplicates.vcf) | Exact copies, shared emails, name-and-phone matches, a note conflict, a chained group, and cases with different UIDs, empty names, or names that match only when name-only matching is enabled. |
| [media.vcf](examples/media.vcf) | Supported birthday forms and an unusual date-time, embedded photos in legacy and data URI formats, a grouped photo, a remote URL, invalid base64, and SVG rejection. |
| [vendors.vcf](examples/vendors.vcf) | Apple, Android, Microsoft, and unknown `X-` fields, including `X-__proto__`, plus standard fields excluded from cleanup. |
| [phones.vcf](examples/phones.vcf) | National and international formats, `00` prefixes, `tel:` values, extensions, letters, short codes, USSD codes, pause characters, and a grouped Apple label. |
| [apple-export.vcf](examples/apple-export.vcf) | Standard and custom Apple labels, labels with punctuation or no usable text, a 1604 birthday, repeated and conflicting anniversary dates, and a `__proto__` group. |
| [vcard4.vcf](examples/vcard4.vcf) | `PREF=1`, `tel:` URIs, a data URI photo, `KIND`, `MEMBER`, `ANNIVERSARY`, `GENDER`, and line folding with CJK text and an emoji sequence. |
| [broken.vcf](examples/broken.vcf) | Missing or unknown `VERSION`, missing `FN` or `N`, stray or nested card markers, a line without a colon, legacy encoding parameters in 4.0, a replacement character, duplicate UIDs, and `KIND:group`. |

## Parser (`vcard-parser.js`)

The local parser handles vCard 2.1, 3.0, and 4.0. It unfolds lines, reads
quoted parameters, decodes quoted-printable values using their declared
charset, and handles escaped separators in structured fields like `N` and
`ADR`. It accepts bare fields such as `TEL:555-0123`. It retains original
property lines for extra `N` or `ADR` components and multi-part `ORG` values.
A missing `FN` gets a display name. The writer
uses it to supply the required `FN` in 3.0 and 4.0 exports, including edits
to the name. The parser also retains earlier occurrences of modeled scalar
properties when the editor presents the last value.

The parser keeps unrecognized parameters on phone, email, URL, address,
and custom-field entries. Unmodeled properties such as `BDAY`, `PHOTO`,
`CATEGORIES`, `UID`, and `REV` go into `unknownLines` as unfolded text.
The parser rejects input over 20,971,520 UTF-16 code units or 250,000 line
breaks. A card over 10,000 property lines is skipped with a warning.

A property-group prefix (`item1.TEL`) is split off the property name, so
grouped TEL/EMAIL/URL/ADR values reach their normal lists. A grouped
`X-ABLabel` becomes the `label` of the item in the same group rather than a
custom field, which is what keeps an Apple-style phone label attached to its
phone. With no modeled target (e.g. `item5.X-ABDATE`) it stays a custom field
with its group kept, so nothing is dropped.

## Writer (`vcard-writer.js`)

The local serializer `serializeVCardFile(contacts, version)` writes vCard
**3.0 by default**. Pass `'4.0'` for a vCard 4.0 export. For
every field the app models, it:

- Emits `VERSION:3.0` or `VERSION:4.0` directly after `BEGIN:VCARD`.
- Uppercases and joins `TYPE=` params (`TEL;TYPE=CELL,PREF:`), never the
  bare `TEL;CELL:` (2.1) or lowercase `TEL;type=cell` (4.0) forms.
- Escapes `\`, `,`, `;`, and newlines per the vCard spec, and folds any
  line over **75 octets** (UTF-8 bytes, not characters) with a single-space
  continuation prefix. Continuation chunks use 74 content octets because the
  space counts too, and a multi-byte character is never split.

The 4.0-specific rules are deliberately small and testable:

- `TYPE=PREF` becomes a separate `PREF=1` parameter; `PREF=0` is dropped.
- `INTERNET` is removed from `EMAIL` TYPE lists.
- A `TEL` value that already starts with `tel:` gets `VALUE=uri`.
- Embedded photos become `PHOTO:data:<mime>;base64,<bytes>`.
- `QUOTED-PRINTABLE` is decoded and the parameter removed; `CHARSET` is
  removed. Both are invalid in 4.0.
- Going back to 3.0, a data-URI photo from a 4.0 source becomes
  `PHOTO;ENCODING=b;TYPE=<MIME>:`.

The writer folds and re-emits most lines in `unknownLines`, including
`UID`, `KIND`, `MEMBER`, and `GENDER`. Version conversion rewrites photo
encoding, maps `ANNIVERSARY` to `X-VCARD-MANAGER-ANNIVERSARY` in 3.0, and
removes legacy encoding parameters in 4.0. For supported contact fields, a
3.0 export retains numeric preference ranks in `X-VCARD-MANAGER-PREF`.
The parser reads both extensions back. Other contact apps may ignore them.
The writer omits malformed structural markers and oversized photo payloads.
See deviation #3 below.

`npm run verify` pins SHA-256 hashes for selected vCard 3.0 fixture exports.

The writer emits a labeled field and its `X-ABLabel` with the same group
prefix. It preserves existing property groups and reserves their prefixes
before numbering new groups. Custom fields with the same prefix stay
grouped on export.

The parser also exports CATEGORIES-line recognition/parsing helpers, and the
writer exports `formatCategoriesLine()`. `categories.js` uses those helpers,
so raw vCard syntax never leaks into the store or UI code. BDAY and PHOTO work
the same way: `isBirthdayLine` / `parseBirthdayLine` and `isPhotoLine` /
`parsePhotoLine` live in the parser, `formatBirthdayLine` / `formatPhotoLine`
in the writer, and `media-fields.js` owns the field semantics.

## Birthday and photo fields (`media-fields.js`)

`BDAY` and `PHOTO` deliberately stay in `unknownLines` instead of becoming
modeled fields, for the same reason as CATEGORIES: the app must never drop or
rewrite an input form it doesn't understand.

- `getBirthday(contact)` reads the first BDAY line, tolerates a group prefix,
  parameters, and any case, and returns `none` / `date` / `noyear` /
  `unusual`. Accepted values include `YYYY-MM-DD`, `YYYYMMDD`, `YYYY-MM`,
  `YYYY`, `--MM-DD`, `--MMDD`, and Apple's `1604-MM-DD` / `1604MMDD`
  no-year placeholder. Unrecognized values appear as read-only text.
- `setBirthday()` removes every BDAY line and adds one canonical line.
  `removeBirthday()` drops them all.
- `getPhotoInfo(contact)` uses the first usable PHOTO line. The UI shows
  links as text. Embedded images need valid base64 and a recognized
  JPEG, PNG, GIF, or WebP structure. The byte limit is 10 MiB and the pixel
  limit is 40 megapixels when the dimensions can be read from the header.
- `setPhoto()` accepts JPEG bytes only (the editor always re-encodes to JPEG),
  removes every old PHOTO line, and writes one `PHOTO;ENCODING=b;TYPE=JPEG:`
  line. `removePhoto()` drops them all.
- `countMediaRemovals()` implements the bulk dialog's live count: a contact
  counts once if it has at least one of the ticked line kinds.

`ContactRow.svelte` turns decoded bytes into a Blob URL only while the row is
expanded and revokes it on collapse and destroy. `ContactEditor.svelte` owns
the date input, the No year flag, canvas resizing (longest side 512, white
background, JPEG quality 0.85), the 10 MB upload cap, and the removal buttons,
which change the draft and take effect on Save.

## Vendor fields (`vendor-fields.js`)

Vendor cleanup exists because imports often keep fields only one phone OS uses.
Only property names that start with `X-` can be vendor fields; every standard
property is ignored, so there is no path in this feature that can remove a
name, phone, email, address, URL, UID, CATEGORIES, BDAY, or PHOTO line.

- Recognition strips a leading `itemN.` group and parameters, then compares
  case-insensitively. The confident prefixes are Apple (`X-AB*`, `X-APPLE-*`,
  `X-ADDRESSBOOKSERVER-*`), Android (`X-ANDROID-*`, `X-PHONETIC-*`), Microsoft
  (`X-MS-*`), Evolution (`X-EVOLUTION-*`), KDE (`X-KADDRESSBOOK-*`), Mozilla
  (`X-MOZILLA-*`), and WhatsApp (`X-WA-*`). Any other `X-` name lands in
  `Unknown (vendor not recognized)`.
- `scanVendorFields(contacts)` returns `Map vendor -> Map property ->
  { lines, contacts, samples }`. Samples are whitespace-collapsed, capped at
  three, and truncated for display. A property present in both `custom` and
  `unknownLines` is counted once, and modeled `itemN.X-ABLabel` values are
  reported as Apple `X-ABLABEL` lines.
- Stored group prefixes (`custom[].group` and `unknownLines`) add one synthetic
  `Property-group prefixes (item1.)` entry under the unknown vendor. That
  entry is informational; prefix removal has its own checkbox.
- `removeVendorFields(contacts, selection)` removes only selected X- fields.
  Selecting Apple `X-ABLABEL` also clears modeled item labels, because those
  labels are backed by label lines rather than separate custom entries.
  Unchanged contacts keep their exact object reference.
- `removeUnusedGroupPrefixes(contacts)` counts each group on one card. A group
  used by exactly one line is stripped from that line; a line is never removed.
  Custom fields lose `group` (set to `''`), and unknown lines go through
  `stripPropertyGroup()`. Prefix removal runs after field removal, so a group
  made unused by the removal is cleaned in the same apply.
- `removeVendorFieldsForContacts(fileId, contactIds, selection,
  removePrefixes)` is the store adapter: one atomic `files.update`, only
  changed contacts replaced and marked `edited`, the original `raw` snapshot
  untouched, the revision bumped once, and one undo step. A null `contactIds`
  means the whole file; an empty selected scope, an empty selection without
  prefix removal, or an unknown file is a no-op.

`VendorCleanupModal.svelte` and `FilePanel.svelte` are presentation only. All
checkboxes start unticked and Apply is disabled until something is selected.

## Vendor conversion (`vendor-convert.js`)

This is the inverse of cleanup: keep the data, but write it in a form other
software understands. Only mappings that are certain are applied; everything
else is reported and left untouched. Rules are `{ id, title, description,
needs40 }`, and only the anniversary rule is marked `needs40`.

- **labels** — a modeled phone/email/URL/address item with a label becomes a
  standard `TYPE`. Apple built-ins map `Mobile -> CELL`, `Home -> HOME`,
  `Work -> WORK`; `Other` and `HomePage` have no standard equivalent and are
  skipped. Any other label (built-in or custom) becomes `TYPE=X-<label>` after
  removing control characters, `"`, `;`, `:`, and `,`, turning whitespace runs
  into one hyphen, trimming edge hyphens, and capping at 40 code points. An
  empty result is skipped. An existing `TYPE` is preserved, and the new token
  is not added when the same token is already present (case-insensitive).
- **birthday-year** — only `BDAY` lines that carry
  `X-APPLE-OMIT-YEAR=1604` **and** a value whose year is 1604 are rewritten to
  the no-year form (`--MM-DD`). The parameter is kept by default; remove mode
  drops it. Other years, missing parameters, and dates that have no accepted
  form are left alone.
- **anniversary** — a grouped `X-ABDATE` whose `X-ABLabel` is
  `_$!<Anniversary>!$_` becomes `ANNIVERSARY`. It is written only when the
  contact has no `ANNIVERSARY`; an existing equal value is skipped silently
  (that is what a second run sees), and an existing different value is
  reported as `target already set`. Other `X-ABDATE` labels are untouched.
- Keep mode (the default) leaves every original vendor line in place. Remove
  mode deletes only the lines that were actually converted, including the
  `X-ABLabel` sibling of a converted `X-ABDATE`; skipped lines are never
  removed. Both modes are idempotent.
- `scanConversions(contacts, ruleIds)` returns per-rule `{ count, contacts }`,
  the selected-rule `total`/`contacts`, at most 100 before/after preview rows,
  skipped groups (reason, count, up to three examples), and a sorted
  no-equivalent list built from `scanVendorFields`. `X-ABLABEL`, `X-ABDATE`,
  and the group-prefix entry are not repeated there. `convertVendorFields`
  returns new contacts (input objects are never mutated) and per-rule counts.
- The writer is unchanged except that custom `X-` type tokens keep their case
  (`TYPE=X-Mother`). A converted field is written with its `TYPE`; the group
  prefix and `X-ABLabel` are written only while the label itself is kept, so a
  label can never attach to the wrong field after a merge.
- `convertVendorFieldsForContacts(fileId, contactIds|null, ruleIds,
  removeOriginals)` is the store adapter: one atomic `files.update`, only
  changed contacts replaced and marked `edited`, the original `raw` snapshot
  untouched, the revision bumped once, and one undo step. No-op calls (unknown
  file, empty scope, no rules, nothing changed) create no step.
- `VendorConvertModal.svelte` is presentation only. All rules start ticked,
  Apply is disabled when the preview total is zero, and the dialog ends with
  **The result is not tested on any device.**

## Phone normalization (`phone-normalize.js`)

Exports often mix `0123 456 789`, `(555) 123-4567`, `0044 …`, and `+44 …`. The
app has no network access and no phone library, so this feature uses a small
local table (`data/country-calling-codes.js`) that was written offline — it is
**not** checked against the ITU E.164 list.

- The table has one entry per country/territory: `{ iso, name, code, trunk,
  keepTrunk }`. `trunk: '0'` is the common case; `trunk: ''` means the country
  is known to have no trunk prefix (all NANP entries, Spain, Portugal, etc.);
  `trunk: null` means the prefix is **unknown**, so national numbers are never
  converted for that country. Italy and the Holy See set `keepTrunk: true`.
- `normalizePhone(value, options)` returns `{ status, result, reason }`. On
  `skipped`, `result` is the original value byte for byte. It refuses to touch
  letters, extensions (`x`, `ext`, `;ext=`, `#`), pause/wait characters (`,`
  and `;`), service/USSD codes (`*`, `#`), numbers with fewer than six digits,
  and anything whose country cannot be determined.
- A `tel:` prefix is stripped for processing and re-attached exactly as it
  arrived. Separator cleaning removes whitespace/NBSP, dots, dashes, and
  `()[]`, while keeping one leading `+`.
- Conversion order: `+…` is already international; `00` becomes `+`; NANP
  numbers are 10 digits or 11 digits starting with `1`; every other national
  number must start with the selected country's trunk prefix (unless
  `keepTrunk`). Everything else is skipped with reason
  `country cannot be determined`.
- `buildPhonePlan` produces replacements keyed by contact id in a `Map`, so
  only changed contacts are copied. `buildPhonePreview` uses the same
  `normalizePhone` calls to build ≤100 before/after rows, counts, and skipped
  groups (reason, count, up to three examples). `formatPhoneApplyLabel`
  produces the button text.
- `normalizePhonesForContacts(fileId, contactIds|null, options)` is the store
  adapter: one atomic `files.update`, only changed contacts replaced and marked
  `edited`, phone ids/types/labels/order preserved, the original `raw` snapshot
  untouched, the revision bumped once, and one undo step. A no-op (unknown
  file, empty selection, no options, or nothing changed) creates no step.
- `PhoneNormalizeModal.svelte` is presentation only. Option 2 cannot be ticked
  until a country is picked, there is no default country, and a `null`-trunk
  country shows the "cannot be converted" note. Nothing changes until Apply.

## State flow

`file-state.js` exports a handful of Svelte stores (`files`, `activeFileId`,
`layoutMode`, `selection`, `pendingDrop`) and every function that mutates
them. Components never mutate a file's `contacts` array directly — they
always go through one of these functions:

`loadFiles` · `createNewFile` · `createFileFromContacts` · `closeFile` ·
`setActiveFile` · `updateContact` · `batchCopyToFile` · `batchMoveToFile` ·
`batchRemove` · `batchSetField` · `setGroupsForSelected` ·
`addGroupToUngrouped` · `removeMediaFields` · `removeVendorFieldsForContacts` ·
`convertVendorFieldsForContacts` · `normalizePhonesForContacts` ·
`toggleSelect` ·
`setManySelected` · `clearSelection` · `countMissingUid` / `addMissingUids` ·
`mergeContacts` · `removeDuplicateCopies` · `mergeDuplicateGroups` ·
`requestDrop` / `resolveDrop` · `markExported` ·
`requestCloseFile` / `cancelClose` / `confirmClose` · `undo` / `redo`

Read-only export is the exception to that mutation list:
`exportSelectedContacts(file, selectedIds)` builds the selected subset in file
order, downloads it as `<base> (selected N).vcf`, and never calls `commit`,
`markExported`, or `clearSelection`. It therefore leaves files, revisions,
history, dirty state and selection untouched.

**Every operation that changes files must use the shared history helper and be
listed in `MUTATING_OPERATIONS`.** The registry lives in `file-state.js`;
`npm run verify` fails when an exported mutating function is missing from it,
and runs a full undo/redo scenario for every name it contains.

`removeMediaFields(fileId, contactIds, { photos, birthdays })` is one atomic
`files.update` for the bulk dialog. It only replaces contacts that actually
carried a selected line (marking them `edited`), leaves every other contact
object untouched, bumps the revision once, and therefore creates exactly one
undo step. A call with nothing ticked, no ids, or an unknown file is a no-op
and records no history.

`removeVendorFieldsForContacts(fileId, contactIds, selection, removePrefixes)`
follows the same pattern for vendor cleanup. It applies field removal first
and unused-prefix removal second inside the same update, so one Apply is one
undo step. An empty selection with the prefix option off is a no-op.

`convertVendorFieldsForContacts(fileId, contactIds|null, ruleIds,
removeOriginals)` follows the same pattern for vendor conversion. It computes
the whole result first and only replaces contacts whose object actually
changed, so a second run with the same options is a true no-op and adds no
undo step. The pre-edit `raw` snapshot is never rewritten.

`normalizePhonesForContacts(fileId, contactIds, options)` follows it for phone
normalization. It changes only `tel[].value`, preserves type labels and order,
replaces only contacts that actually changed (marking them edited), and returns
`{ changed, unchanged, skipped, contacts }`. A null `contactIds` means the
whole file; an empty selected scope, no options, or an unknown file is a no-op.

`createFileFromContacts(name, contacts)` is how the compare feature turns a
kept-contact list into a real open file. It deep-clones every contact with a
fresh `id`, picks a collision-free file name (`X (cleaned).vcf`, then
`X (cleaned) 2.vcf`, ...), appends the file, and makes it active. The source
file is never touched.

## Saved state and unsaved changes

Every file carries a `revision` and a `savedRevision`, both values from one
module-level counter in `file-state.js` — not a per-file `+1`. A token
therefore identifies exactly one state of one file and never repeats, which
is what lets undo restore an old token safely.

`isDirty(file)` is `file.revision !== file.savedRevision`. `dirtyFiles`
also includes files with an export awaiting download confirmation for the
current revision.

- An opened file and a new empty file are born clean (`savedRevision` is set
  to the revision they were created with).
- `createFileFromContacts` (a Compare cleanup result) is born dirty
  (`savedRevision: null`): that content was never exported.
- Every mutation in this file — edit, copy, move, remove, batch field, group
  change, photo/birthday removal, UID repair, merge, duplicate deletion — bumps
  `revision` in the same atomic `files.update` as the data change, and only
  when something actually changed (a no-op group operation leaves the file
  clean). A future rename must bump it too; no rename operation exists today.
- Selection, filters, layout and settings never touch `revision`.
- The worker builds and checks the export plan. A difference opens
  `ExportCheckModal` before any download. A full download records the
  revision in the plan as exported and waits for the user to confirm the
  file reached disk. A plan for an older revision leaves subsequent edits
  unsaved.
- Export of selected contacts (v0.14.0) follows the same check-and-pause
  path but never changes savedRevision. It is a partial copy, not a save of
  the open file.

The UI shows a dot on a dirty file's toolbar chip (tooltip "Unsaved changes")
and an "Unsaved changes" label beside its Export button. `requestCloseFile()`
prompts for dirty files and current exports awaiting confirmation. The page
also warns before unloading while there are unsaved or unconfirmed changes,
or while an edit draft is open.

## History and undo

`history.js` is a pure stack with no store access. `file-state.js` owns the
snapshot shape and applies the step that `undo()`/`redo()` return:

- A snapshot holds the open files, their contact references, import reports,
  and revision metadata. Layout, settings, filters, selection and the active
  file stay outside the snapshot.
- `commit(label, updater)` is the one path every mutating operation uses: it
  computes the next file list, skips the history push when nothing changed,
  records one snapshot, then performs one `files.update`. A multi-file move is
  therefore one step, and a no-op is no step.
- `undo()`/`redo()` restore the snapshot, then drop selected ids that no
  longer exist and keep the active file valid (falling back to the first open
  file, or null).
- Restoring an old `revision` token is what makes a file clean again when the
  undo returns it to its last exported state. The last exported revision of
  every file id is kept in a module-level map, because it must survive a file
  leaving and re-entering the file list (undo close).
- History keeps up to 50 undo steps and drops older steps to limit the
  estimated retained contact data to 100 MiB. The most recent step in each
  stack can exceed that budget. A new action clears the redo stack. `labels()`
  reports the next undo/redo action so the toolbar can name it.
- The toolbar exposes Undo/Redo buttons (disabled when empty, tooltip names
  the action) and a short "Undone: …" message. Ctrl+Z, Ctrl+Y and
  Ctrl+Shift+Z are handled on `window` through `historyShortcut()`, which
  ignores input, textarea, select and contenteditable targets so native text
  undo keeps working.

## Contact matching (`contact-identity.js`)

Accuracy is the whole point of the compare feature, so matching is
deterministic and deliberately conservative. `matchContacts(a, b)` returns
`null` or `{ reason, strength, detail }`, in this priority order:

| # | Match when | Reason | Strength |
|---|---|---|---|
| 1 | Both have a UID and the trimmed values match exactly | `uid` | strong |
| 2 | Any normalized email is equal | `email` | weak if both have names and those names differ, otherwise strong |
| 3 | Normalized phones of at least seven digits match and names match | `phone-name` | strong |
| 4 | Names match, neither contact has an email or phone, and structured name parts agree when both are present | `name` | weak |

Rules that prevent false matches:

- A grouped UID such as `item1.UID` has the same authority as `UID`.
- Different UIDs rule out a match, even when the contacts share an email.

Normalization: emails are trimmed/lowercased with `mailto:` stripped; phones
keep digits only (leading `00` treated as an international prefix). Matching
on the last ten digits requires a ten-digit number without an explicit
international prefix. Names are NFKC, lowercased, whitespace-
collapsed, punctuation-stripped, and compared both given-first and
family-first from `FN` and the structured `N` parts.

`buildContactIndex` + `findMatch` index UIDs, emails, phone tails, and names.
Each indexed value contributes at most 50 candidates to a lookup, so a
shared value in a very large group can leave some matches unreported.

Strong matches take priority when a lookup finds both strong and weak
candidates. Cleanup removes weak matches only when the user opts in.

`compareForCleanup(targetFile, referenceFiles, { includeWeak })` is
`target − references`: a target contact is removed when it has a strong match
in any selected reference file. Selecting only Beta therefore keeps Gamma
copies that are already inside Alpha, which is exactly the Alpha/Beta/Gamma
workflow.

`compareTwoFiles(a, b)` is the read-only general comparison. It pairs in file
order and is **one-to-one**: `findMatch` receives the set of already-paired B
contacts and skips them, so two identical contacts in A pair with two identical
contacts in B, and an unmatched duplicate is reported honestly as only-A or
only-B instead of inflating the match count. Neither file is mutated.

`diffContacts(a, b)` returns 13 `{ label, a, b, same }` rows for the UI:
Full name, Name parts, Organization, Title, Nickname, Note, Phone, Email,
Address, URL, Custom fields, UID, Other properties. Multi-value rows compare
normalized key sets (so reordering the same phones/emails is not a
difference) while displaying each side in its original order. Either side may
be `null`, which renders as missing for contacts that exist in only one file.

## Contact comparison (`ContactCompare.svelte` + `ContactDiff.svelte`)

The second tab is purely a view over `compareTwoFiles`/`diffContacts`.
`ContactCompare` stores the two selected file ids, derives the resolved files
from the `files` store without writing back inside a reactive statement (that
would be the same cycle the cleanup tab hit), and shows matched/only-A/only-B
sections. Each row expands into `ContactDiff`, a fixed-layout table with
differing rows highlighted and `—` for missing values. Filtering passes the
query into the predicate explicitly: Svelte's compiler only tracks dependencies
it can see, so a helper that closed over the query would leave filtered lists
stale.

`countMissingUid` is read-only. `addMissingUids` follows the same one-atomic-
update rule as the mutations above, but only rewrites contacts that lack a
UID: UID is intentionally **not** a modeled field, so presence is derived
from `unknownLines` and a repair appends a generated `UID:` line there
without touching `edited` or `raw`.

Every one of them does one atomic `files.update(...)` (or `selection.update`)
producing new array/object references, which is what makes Svelte's
reactivity pick up the change. If you add a new mutation, follow that
pattern — don't mutate a contact or file object in place.

`setGroupsForSelected(fileId, contactIds, mode, names)` applies add, remove,
or replace to one file's selected contacts in one update. Group sets are
compared case-insensitively; a contact whose result is unchanged keeps the
same object (no edited badge, no rewritten line). Changed contacts get
`edited: true` while their original `raw` snapshot stays untouched.
CATEGORIES syntax stays behind the parser/writer helpers used by
`categories.js`.

## Duplicate finder and merge (`duplicates.js`)

The v0.11.0 duplicate finder works inside **one** file and deliberately
reuses `matchContacts`/`buildContactIndex` from `contact-identity.js` rather
than defining a second idea of "the same person." That means the Compare
feature and the duplicate finder use the same rules to score a pair.

`findDuplicateGroups(contacts, { matchNameOnly })`:

- Ignores cards with no real name, email, or phone. The parser fills an
  otherwise empty card with a synthetic name such as `(no name)` or a string
  made only of `N` separators (`; ; ; ;`), and those must not match each
  other. `isBlankContact` recognizes both forms.
- Excludes name-only matches unless `matchNameOnly` is true. Weak matches
  based on a shared email can still appear in a group.
- Uses the same candidate index as Compare, then unions matched pairs, so
  groups are **connected sets**, not cliques. A group is marked `chained`
  when its matched-pair count is less than `n(n-1)/2`; the dialog warns
  before merging one.
- Reports matched pairs and their reasons, marks identical groups, and
  chooses the contact with the most filled fields as the default primary.
  It breaks ties by UID presence, then by UID value and contact ID. The
  group ID uses the sorted member IDs. All contacts with a repeated
  internal ID are excluded from groups and the dialog reports the problem.

Merging is split into pure building and one atomic store write:

- `findMergeConflicts` lists single-value conflicts. UID, photo, and birthday
  conflicts require a choice before the merge can proceed. Other fields
  prefer the primary's value and fall back in contact-ID order. Notes can
  be joined with a blank line using `NOTE_KEEP_BOTH`.
- `buildMerge` keeps the primary's `id`, `sourceVersion`, and original `raw`
  snapshot. It uses another contact's UID if the primary has none and
  honors the chosen UID when there is a conflict. It combines list values,
  preserving distinct types, Apple labels, and custom-field groups.
  It reports discarded conflict values in `mergeDropped`, combines
  categories, and keeps at most one `UID`, `PRODID`, or `REV`.
- `mergeContacts` replaces the primary and removes the other copies in one
  `files.update`. `removeDuplicateCopies` deletes copies without marking the
  kept contact edited. `mergeDuplicateGroups` applies the bulk "merge all
  identical" plan in one update. All three drop removed ids from that file's
  selection; other selections are untouched.

`DuplicatesModal.svelte` is presentation only: it derives groups and
conflicts from the file, lets the user pick the primary and per-field values,
shows `ContactDiff` against each other copy, and asks for confirmation before
any mutation. The confirmation always states that the file on disk does not
change and the change is lost if the tab closes before export. "Not
duplicates" hides a group for the current dialog session only.

## Contact list and drag-and-drop

`FilePanel.svelte` passes the filtered contacts to `VirtualList.svelte` and
passes selection state to each mounted row. For filtered lists over 200
contacts, the list mounts only the rows within and near the viewport. It
estimates unmeasured row heights and measures mounted rows when they resize.
Finding rows to mount still walks the filtered list. The editor is a separate
dialog mounted by the panel, so scrolling does not discard its draft.

`FilePanel.svelte` creates one `SortableJS` instance per list track, all sharing
`DRAG_GROUP` so any panel can be a source or target for any other. Key
detail: **SortableJS is only used for the drag gesture and for knowing what
was dropped where** (`evt.item.dataset.contactId`, `evt.from`/`evt.to`
`data-file-id`). In `onAdd`, the handler replaces the source clone with
the original Svelte row, then applies the copy or move through
`file-state.js`. This leaves Svelte in control of both lists.

If the dragged row belongs to an active multi-selection in its source file,
the whole selection moves/copies together (checked via `selection` at drop
time) — that's how bulk drag-and-drop works without any special "bulk drag"
mode.

## Deviations from the spec (and why)

1. **The parser is maintained in this project.** The original spec called
   for a library. The local parser retains bare contact fields, vendor
   fields, and unmodeled properties for export.

2. **SortableJS's native `pull:true`/remove-from-source move mechanic isn't
   used.** The spec's technical notes suggested it. Instead, every panel
   uses `pull:'clone'` unconditionally, and the actual copy vs. move vs. ask
   decision happens in JS against the `file-state.js` store, with the
   original row restored after every drop so that Svelte owns rendering
   the results of the store change. This avoids
   two rendering systems (SortableJS's manual DOM mutation and Svelte's
   virtual-DOM-free reactivity) fighting over the same list, which is a
   known source of subtle bugs in Svelte+SortableJS integrations.

3. **Unmodeled properties usually keep their original syntax.** The spec's
   3.0-only rule (e.g. `ENCODING=b` not
   `ENCODING=BASE64`) is enforced for every field the app models. For fields
   it doesn't model, `unknownLines` preserves the *data* by re-emitting the
   original line — but if that line used 2.1- or 4.0-specific parameter
   syntax, that syntax survives too. Fully normalizing arbitrary unmodeled
   properties would mean understanding every vCard property that exists,
   which isn't a "thin serializer" anymore. The writer converts PHOTO between
   3.0 `ENCODING=b` and 4.0 `data:` URI, and removes legacy quoted-printable
   encoding and `CHARSET` for 4.0 export. A 3.0 export preserves
   `ANNIVERSARY` in a readable extension, which the app restores on 4.0 export.
   Other properties such as `LABEL`, `MAILER`, `CLASS`,
   `NAME`, `PROFILE`, and `AGENT` retain their unfolded text. The writer
   applies its own line folding when emitting them.

4. **The project supplies its own virtual list.** `VirtualList.svelte`
   provides measured rows and the scroll container shared with SortableJS.

5. **Only `dragAction` is persisted to `localStorage`,** not the
   tabs/side-by-side layout choice. The spec's settings section mentions
   layout-default persistence as a *future* candidate ("room to add more
   settings later"), and the build-order line for v0.4.0 specifically says
   "drag-action toggle" — so layout persistence was left out rather than
   added speculatively. `settings.js` is written so adding it later is a
   one-line change (add a key to `DEFAULTS`, read/write it from `Toolbar`).

## Known limitations (honestly)

- **Browser checks are run case by case.** The repository includes Node
  verification scripts and a production build check. The browser smoke
  test exercised import, scrolling a 5,000-contact file, editing, drag-and-drop,
  the Check file dialog, and full and selected downloads.
- **The import and export checks use the project's own parser.** They
  look for missing/unknown fields, invalid 4.0 syntax, stray BEGIN/END,
  duplicate UIDs, decoding damage, and writer/re-parse differences. A defect
  shared by the parser and writer can pass the export check. Compatibility
  requires importing the output into the destination client.
- **Virtualization reduces the number of rows in the DOM.** The full
  contact list remains in memory. Parsing, filtering, and exporting still
  process the relevant contact data.
- **Custom field keys are case-normalized to uppercase on save** (via the
  editor's `normalizeCustomKey`) but are left as originally cased if never
  edited. A file with both `X-abLabel` and `X-ABLABEL` from different
  sources would show as two distinct custom fields, not merged.
- **Duplicate scans cap crowded candidate buckets.** The dialog reports
  when that limit may hide a match. The two-file Compare and Clean up views
  can search past the cap.
- **Phone normalization is offline-only.** The calling-code table was written
  without internet access and was not checked against the ITU E.164 list.
  Countries whose trunk prefix was uncertain are stored as `null`, so they
  intentionally only support separator cleaning. `normalizePhone`, the
  plan/preview helpers, the store adapter, undo, and the fixture round trip
  are covered by `npm run verify`. The dialog was also clicked through once in
  the built app (scope, country filter/select, both options, preview table,
  skipped groups, Apply, undo/redo, Escape), but there is no automated UI test.

## How to verify a change

```
npm ci
npm run verify   # fast, no browser — run this after touching src/lib/
npm run build    # catches Svelte/compile errors across all components
npm run dev      # manual check in an actual browser
```

`scripts/verify-core-logic.mjs` is meant to be extended, not treated as
fixed. If you add a new `file-state.js` function or change parser/writer
behavior, add a `check(...)` for it in the matching section.

## Build and serve

```sh
npm ci
npm run build
npm run preview
```

In Windows PowerShell, use `npm.cmd` in place of `npm`. The build writes
the static app, licence, and third-party notices to `dist/`. Preview
serves that directory at `http://127.0.0.1:4173`. Run `npm run start` to
build and start preview in one command. The local development server
uses `http://127.0.0.1:5173`. Both bind to loopback and require their
configured port to be free.

For static hosting, serve the contents of `dist/` from the site root over
HTTP or HTTPS. Browsers restrict direct module loading from `file://`.
The built page includes a fallback Content Security Policy. For hosts
that support custom headers, see the preview headers in [vite.config.js](vite.config.js).
The header policy adds `frame-ancestors 'none'` to block embedding.

## Build order (for context)

Built incrementally, each version adding one thing on top of a working
previous version — v0.1.0 file loading, v0.2.0 multi-panel layouts, v0.3.0
drag-and-drop (copy only), v0.4.0 settings (copy/move/ask), v0.5.0 inline
editing, v0.6.0 selection + batch ops, v0.7.0 new-file creation + the
writer/export, v0.8.0 missing-UID detection + repair, v0.9.0 file cleanup
comparison (Alpha/Beta/Gamma), v0.9.1 general contact comparison, v0.10.0
group management via CATEGORIES, v0.11.0 duplicate finder + merge, v0.12.0
unsaved-changes warning (revision tokens + close/leave guards), v0.13.0
undo/redo, v0.14.0 selected-contact export, v0.15.0 birthday + photo editing
and optional bulk removal, v0.16.0 vendor-specific X- field cleanup, v0.17.0
phone number normalization. There was no dedicated "fix bugs" version —
bugs found while building a later version (e.g. the escaping bug the writer's
own round-trip test caught) were fixed in place rather than deferred.
