# Local vCard Manager — v0.19.0

Local-only, client-side viewer for vCard (`.vcf`) contact files. No uploads, no server, no network calls, no telemetry — everything runs in your browser tab.

Version history: [CHANGELOG.md](CHANGELOG.md). Security policy: [SECURITY.md](SECURITY.md).

## Run it

```
npm.cmd install
npm.cmd run start
```

`start` builds the app and serves `dist/` with Vite preview at **http://127.0.0.1:4173**. The server binds to `127.0.0.1` only, so no other device on your network can connect, and `strictPort` makes it fail instead of silently choosing another port. On Windows you can also double-click `start.cmd` in the project folder.

For iterative development, `npm.cmd run dev` still starts the Vite dev server. Run `npm.cmd run verify` any time after changing `src/lib/` — it's a fast, no-browser regression check (parser, writer, file-state store, undo/redo, duplicate matching/merge, selected export, birthday/photo parsing and removal, vendor-field scanning, cleanup and conversion, phone normalization).

Don't double-click `dist/index.html` directly: the app is loaded as ES modules and browsers block those over `file://`. No network access is required at all — open the page, then disconnect from the internet or check DevTools → Network; every request is local and nothing goes out.

A sample file with mixed vCard versions (2.1 / 3.0 / 4.0) is at `examples/sample.vcf` if you want something to open right away. `examples/no-uid.vcf` is a three-card file with no `UID` lines, useful for trying the v0.8.0 repair flow. `examples/compare-alpha.vcf`, `compare-beta.vcf`, and `compare-gamma.vcf` are a ready-made trio for the compare feature. `examples/duplicates.vcf` exercises the v0.11.0 duplicate finder: exact copies, shared emails, name-and-phone pairs, a note conflict, a chained three-card group, and cards that must never match (different UIDs, empty names, and a name-only pair that stays hidden until you opt in). `examples/media.vcf` covers the v0.15.0 birthday and photo fields: every accepted birthday form, an unusual birthday, a 2.1/3.0/4.0 embedded photo, a grouped photo, a link, invalid base64, and an SVG that must be refused. `examples/vendors.vcf` exercises the v0.16.0 vendor-field cleanup: Apple, Android, Microsoft, unknown vendor fields, `X-__proto__`, and standard fields that must never be listed. `examples/phones.vcf` exercises the v0.17.0 phone normalizer: national and international formats, `00` prefixes, `tel:` values, extensions, letters, short codes, USSD codes, pause characters, and a grouped Apple-labeled phone. `examples/apple-export.vcf` exercises the v0.19.0 vendor-field conversion: Mobile/Home/Work/Other/HomePage and custom labels, a label that cleans down to nothing, a label with quotes/colons/commas, a 1604 birthday, Anniversary dates (including an existing and a different one), and a `__proto__` group.

See **ARCHITECTURE.md** for the internal contact data model, module map, and
an honest list of where this build deviates from the original spec and why
— read that before making changes, especially to `src/lib/`.

## Privacy

Everything runs in your browser tab. Contact files are read locally, parsed in memory, and never uploaded. There is no server component, no network request, no telemetry, and no analytics. Open files live only in memory; exporting writes a new file through your browser's download flow. The only persisted data is your drag-action preference in `localStorage` (`vcard-manager:settings`); contact data is never stored there. Clear it with your browser's site-data controls at any time.

## Build from source

Node.js `^20.19.0 || >=22.12.0` is required (the same range Vite 8 supports).

```
npm ci
npm run build
npm run preview
```

`npm ci` installs the exact locked dependencies, `npm run build` writes the static app to `dist/`, and `npm run preview` serves it at **http://127.0.0.1:4173**. Windows users can use `npm.cmd` instead of `npm` (for example, `npm.cmd ci`).

## Parser note

`src/lib/vcard-parser.js` parses vCard 2.1, 3.0, and 4.0 locally. It handles folded lines, quoted parameters, legacy quoted-printable and charset encodings, and fields such as a bare `TEL:555-1234`. It keeps custom `X-` fields and retains unmodeled properties such as `UID` and `CATEGORIES` for export.

For Apple-style groups, the parser attaches `item1.X-ABLabel` to its matching field, such as `item1.TEL`. The writer gives each retained labeled field a fresh group number so its label stays attached to the correct field.

## Export compatibility

Export writes standard vCard 3.0 by default. The export menu also offers vCard 4.0. Use the default 3.0 export first when moving contacts between apps. Google Contacts and Nextcloud document `.vcf` import. Field support can vary by client, so try a small sample and check fields such as groups, photos, birthdays, and custom labels before importing an entire address book. The built-in export check compares the output with the source using this project's parser. [Google Contacts import guide](https://support.google.com/contacts/answer/15147365?hl=en) · [Nextcloud Contacts manual](https://docs.nextcloud.com/server/stable/user_manual/en/groupware/contacts.html)

## Structure

```
ARCHITECTURE.md      # internal data model, module map, spec deviations — read first
CHANGELOG.md         # version history
src/
  lib/
    vcard-parser.js   # local vCard 2.1/3.0/4.0 parser -> internal contact model
    vcard-writer.js    # internal contact model -> vCard 3.0 (default) or 4.0 text (escaping, octet folding)
    vcard-check.js     # read-only import checks: byte decoding + structural scan of raw text
    export-check.js    # pure export verification: re-parse the output and compare with the source
    file-state.js      # svelte store: files, layout, selection, copy/move/ask-drop, batch ops, group ops, edits, missing-UID repair, file creation, revision tokens + dirty tracking, close-with-unsaved-changes flow, shared commit() and undo/redo
    history.js         # undo/redo stack with a step limit and a retained-memory budget
    contact-identity.js # shared "same contact" rules: UID/email/phone/name normalization and matching
    compare.js          # pure file-cleanup and contact-comparison logic
    duplicates.js       # pure duplicate grouping, conflict detection, and merge building for one file
    categories.js       # pure CATEGORIES group logic: add/remove/replace, dedupe, counts
    media-fields.js     # pure BDAY/PHOTO logic: forms, validation, byte sniffing, base64, size limits, removal
    vendor-fields.js    # pure X- field scan by vendor prefix, selection counting, field/prefix removal
    vendor-convert.js   # pure Apple vendor-field -> standard field conversion: labels, no-year birthday, anniversary
    phone-normalize.js  # pure phone cleanup/conversion; plan, preview, skipped groups
    data/country-calling-codes.js # offline country -> calling code + trunk prefix table
    settings.js         # localStorage-backed settings (drag action, room to grow)
    download.js          # browser file-save helper (kept out of file-state.js on purpose)
    export-file.js       # the one export path: build plan + check -> download -> mark the file saved
    export-selected.js   # pure selected-contact subset + safe "… (selected N).vcf" name
    id.js              # shared id generator
  components/
    Toolbar.svelte      # open/new-file controls, file chips (with unsaved dot), layout toggle, undo/redo buttons, settings gear
    Settings.svelte     # drag-action popover
    DropConfirm.svelte  # "ask each time" confirmation dialog (single or bulk)
    CloseConfirm.svelte # "unsaved changes" dialog when closing a dirty file
    FileCheckModal.svelte # import report: versions, error/warning counts, line numbers
    ExportCheckModal.svelte # pre-download warning when the export check finds differences
    FilePanel.svelte    # per-file list + text/group filters; selection bar; export button; file-actions menu; group operations; SortableJS drop target/source
    VirtualList.svelte  # mounts rows near the viewport on large contact lists
    ContactRow.svelte   # one contact row; checkbox, drag handle, group badges, expandable detail, edit toggle
    ContactEditor.svelte # inline field editor, mounted inside a row while editing
    RemoveFieldsModal.svelte # choose photos/birthdays and selected/all scope, then confirm removal
    VendorCleanupModal.svelte # scan X- fields by vendor, tick fields/prefixes, then confirm removal
    VendorConvertModal.svelte # preview vendor-field conversion (labels, birthday year, anniversary), then apply
    PhoneNormalizeModal.svelte # preview phone cleanup/conversion, then apply one store update
    BatchEditModal.svelte # set one field across every selected contact
    GroupEditModal.svelte # add/remove/replace groups across a selection
    DuplicatesModal.svelte # find, compare, merge, or delete duplicate contacts in one file
    CompareModal.svelte # tabbed Compare dialog: cleanup + contact comparison
    ContactCompare.svelte # two-file contact comparison: matched/only lists, filter
    ContactDiff.svelte  # field-by-field table for one contact (or one side only)
  routes/
    index.svelte      # main layout
scripts/
  verify-core-logic.mjs # regression check — `npm run verify`
examples/
  sample.vcf           # mixed-version test fixture (includes one card with a UID)
  no-uid.vcf           # three cards with no UID lines
  compare-alpha.vcf    # target file: originals + Beta copies + Gamma copies
  compare-beta.vcf     # two contacts also present in compare-alpha.vcf
  compare-gamma.vcf    # two contacts also present in compare-alpha.vcf
  groups.vcf           # CATEGORIES fixture: ungrouped, single/many, escaped comma, prefix, duplicates
  duplicates.vcf       # duplicate-finder fixture: UID/email/phone/note/chained cases plus non-matches
  media.vcf            # birthday/photo fixture: all date forms, unusual, embedded/link/invalid images
  vendors.vcf          # vendor-field fixture: Apple, Android, Microsoft, unknown, __proto__, standard fields
  phones.vcf           # phone fixture: national/international formats, tel:, extensions, letters, short/USSD codes
  apple-export.vcf     # vendor-conversion fixture: labels, 1604 birthday, anniversaries, __proto__ group
  vcard4.vcf           # vCard 4.0 fixture: PREF=1, tel: URIs, data-URI photo, KIND/MEMBER, CJK + emoji folding
  broken.vcf           # deliberately broken fixture: missing/unknown VERSION, stray BEGIN/END, nested BEGIN, 4.0 QP
```
