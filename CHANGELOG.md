# Changelog

## Unreleased

- Completed the duplicate and merge audit follow-up. Strong matches take priority in comparisons, and explicitly international phone numbers require a full match with each other. Merges preserve distinct Apple labels, require a choice for conflicting UIDs, photos, and birthdays, and pick fallback values consistently. The duplicate finder skips every contact with a repeated internal ID and shows a warning. Bulk merge leaves contacts with different labels for review.

- Hardened the local app: the preview server now sends the production CSP (including `frame-ancestors 'none'` and `connect-src 'none'`) plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, while a meta CSP in `index.html` covers the dev server and header-less static hosts; persisted settings now accept only known keys and a valid drag action (SEC-1, SEC-2, SEC-6). Added MIT licensing and third-party notices, a security policy, and README privacy/build-from-source sections.
- Fixed the remaining performance audit findings: contact saves compare structurally without serializing `raw`, multiple files are read and parsed concurrently while keeping input order, and history now has a 100 MB retained-byte budget alongside the 50-step cap (PERF-2, PERF-3, PERF-5); the contact list is virtualized, selection is passed to each row as a prop, and header counts/groups are cached by file revision (PERF-7..PERF-9); duplicate scans, file checks, exports, and both compare views now yield to the browser, cache by revision, and show a working state (PERF-10); photo decoding is keyed on the PHOTO line text, and the search haystack is cached per contact (PERF-11, PERF-12).
- Fixed the phone, vendor and media audit findings: `+44 (0)` is cleaned correctly, international access prefixes (including AU `0011`) are only stripped for the selected country and a known destination, national lengths and the AR/BR/BY/IT conventions are enforced, and São Tomé and Príncipe is in the country table (COR-23..COR-28); Apple/shared vendor keys are attributed correctly (COR-29); anniversaries reject impossible dates, ignore empty targets, remove equal vendor copies, refuse ambiguous multiples, and are never written into a 3.0 card, while a conflicting 1604 birthday no longer leaves two `BDAY` lines (COR-30..COR-33); reduced `YYYY-MM`/`YYYY` birthdays are accepted, impossible dates are rejected, and photo size/pixel caps, truncated-image checks and multi-PHOTO handling are enforced (COR-34..COR-36); imports, file checks and exports now cap file size, line/property counts and photo payloads (SEC-4, SEC-5).
- Fixed the duplicate/merge, compare and file-state audit findings: candidate buckets are now capped so many contacts sharing one name/email/phone can no longer cause all-pairs slowness (PERF-1, PERF-6); UIDs are read through grouped `item1.UID` lines, compared exactly, and retained on merge (COR-11, DUP-2/3/4); email matches with conflicting names are weak, weak name-only matches require both sides to lack identifiers and agree on N parts, and phone matches need at least 7 digits with no cross-country tail match (DUP-1/9/10); list union keys now include type/label/group and custom fields compare as a sorted multiset (COR-4, DUP-5, QUAL-5); merges refuse an unresolved photo/birthday conflict, report dropped values, keep the bulk path to identical groups, pick a deterministic primary, and re-id copied/merged sub-items (DUP-6/7, ST-5); duplicate contact ids are surfaced instead of grouped (DUP-8); an exported-but-unverified file still warns on unload and can be confirmed, undo of a close restores the saved revision, stale dialogs are cleared, same-file drops are distinguishable, moved ids leave the source selection, cancelling a drop keeps it, and ids/UUIDs avoid `crypto.randomUUID` (ST-1/2/3/4/6/7, COR-5/9, QUAL-3, QUAL-4, PERF-4).
- Replaced the `cozy-vcard` dependency with a hand-written parser for FN/N/ORG/TITLE/NOTE/NICKNAME that honors quoted parameters, quoted-printable/CHARSET, escaped semicolons and BOMs, and never drops a card. Unknown parameters, extra N/ADR components and multi-part ORG are now preserved, a synthesized FN is display-only, and every written value is escaped (including CR). The export check also validates photo base64 and photo MIME, and a failed check always pauses the download.
- Fixed the UI and accessibility audit findings: all 12 dialogs share one modal action that focuses the dialog, traps Tab, handles Escape only in the top layer, returns focus, makes the background inert and locks scrolling (QUAL-6, QUAL-8, QUAL-9); the file chip uses sibling buttons, the drag handle is a labelled button with a keyboard "Move to…" path, and the batch target picker is labelled (QUAL-10..QUAL-12); contrast is raised and warn buttons use dark text (QUAL-13); the select-all checkbox shows an indeterminate state (QUAL-14); toggle state is exposed with `aria-pressed`/`aria-current` and the Compare tabs no longer claim incomplete tab roles (QUAL-15); file menus and Settings share popover focus/Escape behaviour (QUAL-16); load, export, check, duplicate-scan, merge-conflict and compare failures now show messages and disable unsafe actions (QUAL-17..QUAL-20); and the phone preview key includes the row index (QUAL-21).

## v0.19.0

- The file-actions menu has **Convert vendor fields…**. Choose the selected contacts or the whole file, tick one or more rules, preview every change, then apply. Every rule is ticked by default and each one shows its change and contact count.
- **Custom labels** turns an Apple grouped `X-ABLabel` on a phone, email, URL, or address into a standard `TYPE`: `Mobile` becomes `CELL`, `Home` becomes `HOME`, `Work` becomes `WORK`, and any other label becomes `TYPE=X-<label>`. Quotes, semicolons, colons, commas, and control characters are removed, spaces become one hyphen, the value is capped at 40 characters, and an existing `TYPE` is kept and never duplicated (compared case-insensitively). `Other` and `HomePage` have no standard equivalent and are left alone.
- **Birthday without a year** turns `BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-15` into the no-year form `BDAY;X-APPLE-OMIT-YEAR=1604:--03-15`. A different year, a date without the parameter, or an impossible date is left unchanged.
- **Anniversary date** turns a grouped `X-ABDATE` labeled `Anniversary` into the standard `ANNIVERSARY` field. It only writes the field when the contact has no anniversary yet; an existing `ANNIVERSARY` is never overwritten. The dialog marks this rule as vCard 4.0 only.
- **Remove the vendor line after conversion** is off by default. When ticked, only lines that were actually converted are removed; skipped and unconverted lines always stay. Running the same conversion twice changes nothing the second time.
- Fields with no standard equivalent — `X-ABUID`, `X-APPLE-*`, `X-ABRELATEDNAMES`, `X-SOCIALPROFILE`, `X-PHONETIC-*`, `X-ABADR`, and every other unmapped `X-` field — are listed as **No standard equivalent (left unchanged)** with their line and contact counts. They are never touched.
- The dialog previews before → after (at most 100 rows) with the total, groups skipped values by reason with examples, and ends with **The result is not tested on any device.**
- A converted field exports with its `TYPE`; its group prefix and `X-ABLabel` are written only when the original label is kept, so labels cannot cross-wire after a merge. Custom `X-` type tokens keep their case (`TYPE=X-Mother`). The default 3.0 output of the existing fixtures is still byte-identical.
- Apply uses one atomic `files.update`: only changed contacts are replaced and marked edited, the original `raw` snapshot stays untouched, the file becomes dirty, and one undo step restores everything.
- Added `examples/apple-export.vcf` with Mobile/Home/Work/Other/HomePage and custom labels, a label that cleans down to nothing, a label with quotes/colons/commas, a CJK label, a 1604 birthday, Anniversary dates (including an existing and a different one), and a `__proto__` group.
- Added `npm run verify` checks for every mapping and skip reason, label cleanup and the 40-character cap, duplicate `TYPE`, both birthday forms, anniversary conflicts, keep/remove modes, idempotence, the no-equivalent list, the 100-row preview, 5000 contacts, a 1 MB label, bad input, `__proto__`, 3.0/4.0 round trips, store atomicity/undo, the fixture, and the unchanged 3.0 fixture hashes.

## v0.18.0

- The panel's **Export (.vcf, 3.0)** button now has a **▾** menu with **Export as vCard 4.0**. The default button still writes 3.0, and the batch bar's **Export selected (N)** has the same 4.0 choice.
- The default 3.0 export and its output bytes are unchanged for ASCII files; the existing fixtures are pinned by SHA-256 in `npm run verify` to prove it.
- 4.0 export writes `VERSION:4.0` directly after `BEGIN:VCARD`, turns `TYPE=PREF` into `PREF=1`, drops `INTERNET` from email types, adds `VALUE=uri` to `tel:` phone values, writes embedded photos as `PHOTO:data:image/…;base64,…`, and removes `QUOTED-PRINTABLE`/`CHARSET`.
- Exporting a 4.0 data-URI photo back to 3.0 writes `PHOTO;ENCODING=b;TYPE=…:`. `LABEL`, `MAILER`, `CLASS`, `NAME`, `PROFILE`, `AGENT`, and every other property the app does not model pass through unchanged — nothing is silently dropped.
- Long lines are now folded by UTF-8 octets (75 bytes per physical line, including the continuation space) instead of characters, so accents, CJK text, and emoji never split into damaged characters.
- The file-actions menu has **Check file…**. It reports card and version counts, plus every problem with its line number: missing or unknown `VERSION`, missing `FN`, missing `N` in 3.0, a late `VERSION`, a line without a colon, stray or nested `BEGIN:VCARD`/`END:VCARD`, 4.0 `QUOTED-PRINTABLE`/`CHARSET`, duplicate UIDs, replacement characters from decoding, and `KIND:group`.
- Imports decode UTF-8 by default and honour a UTF-8, UTF-16LE, or UTF-16BE byte-order mark; damaged bytes are counted and reported instead of hidden. If the file has errors, the panel shows **N problems found. Open 'Check file' for details.**
- Every export is re-parsed and compared with the contacts it came from before the download starts. If anything differs, **Export check found N difference(s)** pauses the download, lists up to 50 field-by-field differences, and asks **Download anyway** or **Cancel**. The same pause applies to full exports, selected exports, and **Export first** in the unsaved-changes dialog.
- A full export still marks the file saved only when the download actually starts; a selected export never marks it saved, and a paused export leaves the file dirty.
- `Check file` and the export check are read-only: they never change a contact, never add an undo step, and never touch the selection.
- Added `examples/vcard4.vcf` (PREF, `tel:` URIs, data-URI photo, KIND/MEMBER, ANNIVERSARY, GENDER, CJK and emoji) and `examples/broken.vcf` (one card for each import problem).
- Added `npm run verify` checks for BOM decoding, replacement characters, empty/random/1 MB/5 MB input, every `broken.vcf` code and line, version/PREF/INTERNET/VALUE=uri rules, octet folding, all four 3.0↔4.0 round trips, the export check (damaged field, missing card, pause/download/mark-saved), the dialog caps, store and undo integration, and the unchanged 3.0 fixture hashes.

## v0.17.0

- The file-actions menu has **Normalize phone numbers…**. Choose selected contacts or the whole file, then tick **Remove spaces, dashes and brackets** and/or **Write numbers with the country code (+…)**.
- Option 2 only turns on after a country is picked; there is no default country. The country picker has a text filter and shows labels such as `+60 Malaysia`. A country whose trunk prefix is not known shows **National numbers cannot be converted for this country.**
- Conversion rules: `+…` is already international, a leading `00` becomes `+`, a national number starting with the country's trunk prefix loses that prefix (unless the country keeps it, like Italy) and gains `+code`, and NANP numbers use the 10-digit or 11-digit-starting-with-1 rule.
- Letters, extensions (`x`, `ext`, `;ext=`, `#`), pause/wait characters (`,` and `;`), service/USSD codes (`*`, `#`), and numbers with fewer than six digits are never changed. A `tel:` prefix is processed after the prefix and kept.
- The dialog previews before → after (at most 100 rows), shows the total count, and groups skipped numbers by reason. Nothing changes until **Apply (N numbers in M contacts)**.
- Apply uses one atomic `files.update`: only changed contacts are replaced and marked edited, phone types/labels/order are preserved, the pre-edit snapshot stays untouched, the file becomes dirty, and one undo step restores everything. Running the same normalization again is a no-op.
- Added `examples/phones.vcf` with national and international formats, `00` prefixes, `tel:` values, extensions, letters, short codes, USSD codes, pause characters, and a grouped labeled phone.
- Added `npm run verify` checks for the local calling-code table, every conversion and skip rule, idempotence, `tel:` handling, preview/apply counts, store atomicity/undo, export/re-parse, the fixture, and bad input (1 MB line, odd characters, `__proto__` group/property/ISO).

## v0.16.0

- The file-actions menu has **Vendor fields…**: it scans the file (or the selected contacts) for `X-` fields and groups them by the vendor the prefix belongs to: Apple, Android, Microsoft, Evolution, KDE, Mozilla, WhatsApp, and **Unknown (vendor not recognized)** for everything else.
- Only confident prefixes are named as a vendor: Apple `X-AB*`, `X-APPLE-*`, `X-ADDRESSBOOKSERVER-*`; Android `X-ANDROID-*`, `X-PHONETIC-*`; Microsoft `X-MS-*`; Evolution `X-EVOLUTION-*`; KDE `X-KADDRESSBOOK-*`; Mozilla `X-MOZILLA-*`; WhatsApp `X-WA-*`. Standard properties are never listed or removed.
- Each field shows its line count, contact count, and up to three sample values. Property-group prefixes (`item1.`) are counted as one extra informational entry instead of being mistaken for a field.
- Pick individual fields or **select all** for one vendor; every checkbox starts unticked and nothing changes until **Apply**. Unknown fields show a warning that they may hold data worth keeping, and Apple's `X-ABLabel` selection notes that removing labels can remove custom names such as "Mother".
- **Remove unused group prefixes (item1.)** strips a prefix only when exactly one line on that card still uses it. A line is never removed by this option; it only loses its `itemN.` part.
- Removal uses one atomic `files.update`: only contacts that actually change are replaced and marked edited, the pre-edit source snapshot stays unchanged, the file becomes dirty, and one undo step restores everything.
- Added `examples/vendors.vcf` with Apple, Android, Microsoft, unknown, `X-__proto__`, and standard fields that must never appear in the list.
- Added `npm run verify` checks for prefix detection, case/parameter/group handling, line and contact counts, deduplication across stores, unknown-vendor grouping, unsafe property names, 5000-contact counting, label removal, prefix counting/removal, store atomicity/undo, bad input, and a 1 MB regex case.

## v0.15.0

- Expanded contacts now show their **Birthday** and **Photo**.
- Birthday accepts `YYYY-MM-DD`, `YYYYMMDD`, `--MM-DD`, `--MMDD`, and Apple's `1604-MM-DD` no-year placeholder (also `1604MMDD`). The placeholder is treated as no year. Anything else, including a time suffix, is shown read-only as unusual text and is left untouched.
- The inline editor has a date input with **No year** and **Remove birthday**. Saving writes one canonical `BDAY` line (`YYYY-MM-DD` or `--MM-DD`) and removes every old birthday line.
- The editor's photo picker accepts JPEG, PNG, and WebP up to 10 MB, resizes the longest side to 512 pixels, and saves a JPEG at quality 0.85 on a white background. **Remove photo** takes effect on Save.
- Embedded JPEG, PNG, GIF, and WebP photos are decoded from their bytes and shown as a local Blob thumbnail only when the row is expanded. Photos over 5 MB, invalid base64, non-image bytes, and SVG show **Photo cannot be shown.**
- `PHOTO;VALUE=uri` and bare `http(s)` links show **Linked photo (not loaded)** and are never fetched.
- The file-actions menu has **Remove photos or birthdays…**. Both checkboxes start unticked, nothing changes until you choose a field and confirm, and the dialog shows the affected contact count for selected contacts or the whole file.
- Removals use one atomic `files.update`: only contacts that had the selected lines are replaced and marked edited, the pre-edit source snapshot stays unchanged, the file becomes dirty, and one undo step restores everything.
- Added `examples/media.vcf` with every birthday form, an unusual birthday, a 2.1/3.0/4.0 embedded photo, a grouped photo, a link, invalid base64, and an SVG.
- Added `npm run verify` checks for date/photo parsing, byte sniffing, base64 and data URIs, size limits, write/remove/round-trip, 5000-contact counting, undo/dirty state, and the new fixture.

## v0.14.0

- The batch bar now has **Export selected (N)**. It downloads a vCard 3.0 file containing only the checked contacts, in the file list's order — not the order they were selected.
- **N** includes every selected contact, even ones the current text or group filter hides. The button's tooltip says so: **Includes selected contacts hidden by the filter.**
- The download is named `<file name without .vcf> (selected N).vcf`. Path separators, control characters and Windows-forbidden characters are replaced, reserved device names are avoided, and the name is length-limited.
- The selected export reuses the existing writer and download helper, so it keeps the same forced `VERSION:3.0`, escaping, folding and `unknownLines` passthrough as the full export.
- This is a partial copy, not a save: it does not change file state, `savedRevision`, dirty state, undo/redo history, or the selection. An empty selection starts no download.
- Added `npm run verify` checks for selection/order/count, filter-hidden contacts, re-parsing the output, unchanged state/dirty/history/selection, empty selections, filename sanitization, and bad input including empty input, 5000 contacts, odd characters, a 1 MB name, and `__proto__` group/property names.

## v0.13.0

- **Undo and redo every change**: open, new file, close, edit, copy, move, remove, batch field, group add/remove/replace, add-group-to-ungrouped, missing-UID repair, Compare cleanup creation, merge, duplicate deletion, and bulk duplicate merge.
- The toolbar has **Undo** and **Redo** buttons. Their tooltips name the action (`Undo Edit contact`, `Redo Remove 2 contacts`), they are disabled when there is nothing to do, and a short **Undone: …** / **Redone: …** message confirms each step.
- Keyboard: **Ctrl+Z**, **Ctrl+Y** and **Ctrl+Shift+Z** (Cmd on macOS). While focus is in an input, textarea, select or contenteditable element, the browser's own text undo is left alone.
- Every mutating operation goes through one shared `commit()` and is listed in `MUTATING_OPERATIONS`; `npm run verify` fails if an exported mutating function is missing from that list.
- One step per operation, even when it touches several files (move, copy); no-ops such as applying an existing group or repairing a file that already has UIDs create no step. History keeps the last 50 steps, and a new action clears redo.
- Undo restores contacts and revision tokens but deliberately not layout, settings, filters, selection, the active file or the last-exported revision. Selected ids that no longer exist are dropped, the active file stays valid, and undoing an edit back to the exported state makes the file clean again.
- Added `npm run verify` checks for every mutating operation, the 50-step cap, redo clearing, 5000-contact object sharing, selection/active-file cleanup, undo-close restoration, clean/dirty transitions, and bad input (empty, 1 MB, odd characters, `__proto__`).

## v0.12.0

- Every open file now tracks a **revision token** and a `savedRevision`. Edits still live only in memory until you export, so the app can now tell you when closing the tab would lose work.
- A file is **dirty** when its current revision differs from the revision that was last exported. Opened files and brand-new empty files start clean; a Compare cleanup result (or contacts added to a new file) starts dirty.
- Dirty files show a dot on their toolbar chip (tooltip **Unsaved changes**) and an **Unsaved changes** label beside the panel's Export button.
- Closing a dirty file asks first: **Export first** (starts the download, then closes it), **Close without saving**, or **Cancel**. A clean file closes immediately, as before.
- While any file is dirty, leaving or reloading the page triggers the browser's standard "leave site?" confirmation. No file is auto-saved and no contact data is stored.
- Export marks the file clean at the moment the download **starts** — the browser cannot confirm that it finished. Export of selected contacts (planned v0.14.0) will not change `savedRevision`.
- Added `npm run verify` checks for the whole lifecycle (opened/created/exported/re-edited), for selection and layout changes, for unique tokens, and for bad input including empty files, 5000 contacts, odd file names, and `__proto__` group/property names.

## v0.11.0

- The file-actions menu now has **Find duplicates (N groups)**, which opens a dialog that groups duplicate contacts inside that one file.
- Matching reuses the Compare rules exactly: same UID, same email, or same name **and** phone. Different UIDs never match, empty values never match, and name-only pairs stay hidden unless you tick the opt-in box.
- A group is a connected set of matches. When not every contact matches every other contact directly, the dialog warns that the group is chained and asks you to check it carefully.
- Pick which contact to keep, review a field-by-field diff against every other copy, and choose the value to keep for conflicting single fields. Notes can also be joined with **Keep both**.
- **Merge** unions phones, emails, URLs, addresses, custom fields, and CATEGORIES; keeps the primary's UID, REV, PRODID, id, and original-source snapshot; never adds a second UID; and marks the result edited. **Delete the other copies** keeps one contact untouched. **Not duplicates** hides a group for this session.
- **Merge all identical duplicates (N groups)** performs every fully identical group in one atomic update. All changes stay in memory until you export; the original file on disk is never modified.
- Added `examples/duplicates.vcf` covering exact copies, shared email, name-and-phone, note conflicts, a chained group, different UIDs, empty names, and the name-only opt-in pair.
- Production builds now inject a Content-Security-Policy meta tag into `dist/index.html` only; the dev server and source `index.html` are unchanged.

## v0.10.0

- Contacts can carry multiple groups through vCard `CATEGORIES`, shown as small badges on each row.
- The batch bar has a **Groups…** action that can add, remove, or replace groups across the current selection in one atomic update.
- Group names are matched case-insensitively; duplicates are collapsed, and a literal comma in a group name is written as `\,`.
- The panel header can filter by any group in the file or by **No group**; select-all-visible continues to select only what the filters show.
- The file-actions menu can add one chosen group to every contact that has no groups.
- `examples/groups.vcf` covers ungrouped, single-group, multi-group, escaped-comma, property-prefixed, and duplicate-case cards.
- Export remains vCard 3.0 and preserves every other unmodeled vCard line.

## v0.9.1

- The **Compare** dialog now has a **Compare contacts** tab that compares any two open files.
- It reports how many contacts are in both files, only in the first, and only in the second — using the same matching rules as the cleanup feature.
- Each matched pair shows why it matched (same UID, same email, same name and phone, or name only) and whether the contacts are identical or how many fields differ.
- Expand any contact for a field-by-field table. Differing rows are highlighted, missing values show `—`, and reordered phone/email/URL lists are not treated as differences.
- Matching is one-to-one, so duplicate contacts line up with duplicates instead of collapsing onto one contact or inflating the counts.
- A filter box narrows all three lists. Comparison is read-only: neither file is changed.

## v0.9.0

- **Compare** button in the toolbar (shown when 2+ files are open) opens a plain-language **Clean up a file** dialog.
- Pick the file to clean (for example Alpha), then tick the files whose contacts should be removed (for example Beta). Every contact that also appears in a ticked file is removed from the result; Gamma contacts stay because Gamma is not ticked.
- This reproduces the Alpha/Beta/Gamma workflow: `Alpha − Beta` keeps Alpha's originals **and** the Gamma contacts already inside Alpha, without touching the original Alpha file.
- Matching is conservative: same UID, same email, or same name **and** phone. A matching name alone is shown as a separate, opt-in option, because it is less certain. Different UIDs never match, even if an email is shared.
- The result is a new open file such as `Alpha (cleaned).vcf` with fresh contact ids, ready to export. The dialog shows how many contacts will be kept/removed and lists the removals with the reason for each.
- `examples/compare-alpha.vcf`, `compare-beta.vcf`, and `compare-gamma.vcf` demonstrate the full workflow.

## v0.8.0

- Detects contacts with no `UID` line and shows a warning banner: Nextcloud may refuse to import the file, which is a real problem with `UID`-less exports such as those from Fossify Contacts.
- Adds a ⋯ file-actions menu to each panel. **Add missing UIDs (N)** appends a unique `UID:` line to every card that lacks one, in one atomic update.
- Cards that already have a UID are left completely untouched. Repaired cards are not marked **edited**, and their original-source snapshot is not rewritten.
- Export already re-emits `unknownLines` verbatim, so the added `UID:` lines are included in the exported `.vcf, 3.0` file. No existing behavior or UI changed.
- `examples/no-uid.vcf` is a three-card fixture with no UIDs; `examples/sample.vcf` gains one card that already has a UID.

## v0.7.1

- Added `npm.cmd run start`: builds the app, then serves `dist/` with `vite preview` on `http://127.0.0.1:4173`.
- The preview server is bound to `127.0.0.1` only, with `strictPort` enabled, so it is unreachable from other devices on the network.
- Added `start.cmd` for double-click launching from the project folder.
- Verified the production build makes no runtime network calls and works fully offline. No UI or behavior changes.

## v0.7.0

- **New file** button in the toolbar creates an empty open file (auto-named `untitled.vcf`, `untitled-2.vcf`, ...) and switches to it — drag or batch-add contacts into it from any other open file exactly as you would between two loaded files.
- **Export (.vcf, 3.0)** button on every panel downloads that file's current contacts as a real vCard 3.0 file: forced `VERSION:3.0`, uppercased `TYPE=` params, proper `\,` `\;` `\\` `\n` escaping, and line folding at 75 characters.
- Any property the app doesn't have a field for — `PHOTO`, `BDAY`, `CATEGORIES`, `UID`, anything — is preserved verbatim from import through export rather than silently dropped, even though there's no UI to edit it. This closed a real gap: earlier versions kept this data in the "Show original source" snapshot but would have dropped it forever on export.
- Fixed a real bug the writer's own round-trip check caught: hand-parsed fields (phone/email/address/custom) were never unescaping `\,` `\;` `\\` `\n` on read, so a value containing a literal comma or semicolon came out slightly wrong. Fixed in the parser; verified by re-parsing this app's own export.
- `npm run verify` runs a permanent regression script (`scripts/verify-core-logic.mjs`, 39 checks) against the parser, writer, and every file-state operation — no browser needed. Run it after changing anything in `src/lib/`.

## v0.6.0

- Checkbox on every contact row, plus a "select all visible" checkbox in the panel header (respects the current filter — selecting-all only selects what's shown, without losing a selection made under a different filter).
- Selecting one or more contacts shows a batch bar: **Remove**, **Add to…** (copies the selection into another open file, chosen from a dropdown — works in tabs mode too, unlike drag), **Edit field…**, and **Clear**.
- **Edit field…** opens a small dialog to set Full name / Organization / Title / Note to one value across every selected contact in one go. It overwrites rather than merges, and says so. Fields you didn't target — including custom `X-` fields — are untouched, same guarantee as single-contact editing.
- Dragging a selected contact now drags the **whole selection**, not just the row under the cursor — copy, move, and ask-each-time all handle a multi-contact drop the same way they handle one (the confirm dialog says "3 contacts" instead of naming one).
- Batch remove/add/move clear the selection afterward so old checkmarks don't linger on contacts that already left.

## v0.5.0

- Expand a contact and click **Edit** to change any field inline: name parts, org, title, nickname, note, and every phone/email/URL/address — each of those supports adding or removing entries, not just editing one value.
- Custom `X-` fields are editable too, and can be added or removed; keys are normalized to start with `X-` on save so they stay valid.
- Fields you never touch — including custom fields you don't open — pass through unedited; editing one field never drops another.
- Saving doesn't rewrite the "original source" snapshot (used by "Show original source"): that stays exactly what was in the file when it was opened, and the contact gets a small **edited** badge so it's clear the fields above no longer match that snapshot. A real vCard writer/re-serializer is v0.7.0's job, once there's export to build it for.
- Empty rows (an "Add" click with nothing typed in) are dropped silently on save rather than left as clutter; an address only counts as empty if every one of its sub-fields is blank.

## v0.4.0

- ⚙ Settings popover in the toolbar sets the default drag action: **Copy**, **Move**, or **Ask each time** — persisted to `localStorage` (`vcard-manager:settings`), so it survives a reload.
  - Copy: unchanged from v0.3.0 — the original is untouched, the copy gets a new internal id, and it carries every field (including custom `X-` fields and the full raw source block) since it's built from the full stored contact record rather than whatever's visible.
  - Move: the contact is relocated — removed from the source file, added to the target, same internal id (no duplicate left behind).
  - Ask each time: dropping shows a small confirm dialog naming the contact, source file, and target file, with Copy / Move / Cancel.
- Drag a contact by its ⠿ handle onto another open file's panel; the action above decides what happens.
- Cross-file drag only has somewhere to land in **side-by-side** layout — tabs mode only ever has one file's list in view, so there's nothing to drop onto. Switch layout to side-by-side to move contacts between files.
- Dropping into a filtered list still adds the contact to that file even if the current filter text hides it — clear the filter to see it.
- Open one or more `.vcf` files — use the "Open .vcf file(s)" button.
- Once 2+ files are open, a **Tabs / Side-by-side** toggle appears in the toolbar:
  - **Tabs** — one file visible at a time; switch via the chip strip.
  - **Side-by-side** — every open file gets its own scrollable column, each with its own filter box and a header for closing it, for comparing contacts across files. Not persisted between reloads yet — that's v0.4.0.
- Contact list per file, with a filter box.
- Click a contact to expand every field: name parts, org/title, all phone numbers/emails/addresses/URLs with their type labels, note, and any custom `X-` fields — nothing is dropped, even fields the underlying parser library normally silently discards (see note below).
- "Show raw vCard" reveals the exact original source block for that contact.
- Files with vCard 2.1 entries get a warning banner, per spec.
