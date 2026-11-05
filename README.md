# Local vCard Manager — v0.9.1

Local-only, client-side viewer for vCard (`.vcf`) contact files. No uploads, no server, no network calls, no telemetry — everything runs in your browser tab.

## Run it

```
npm.cmd install
npm.cmd run start
```

`start` builds the app and serves `dist/` with Vite preview at **http://127.0.0.1:4173**. The server binds to `127.0.0.1` only, so no other device on your network can connect, and `strictPort` makes it fail instead of silently choosing another port. On Windows you can also double-click `start.cmd` in the project folder.

For iterative development, `npm.cmd run dev` still starts the Vite dev server. Run `npm.cmd run verify` any time after changing `src/lib/` — it's a fast, no-browser regression check (parser, writer, file-state store).

Don't double-click `dist/index.html` directly: the app is loaded as ES modules and browsers block those over `file://`. No network access is required at all — open the page, then disconnect from the internet or check DevTools → Network; every request is local and nothing goes out.

A sample file with mixed vCard versions (2.1 / 3.0 / 4.0) is at `examples/sample.vcf` if you want something to open right away. `examples/no-uid.vcf` is a three-card file with no `UID` lines, useful for trying the v0.8.0 repair flow. `examples/compare-alpha.vcf`, `compare-beta.vcf`, and `compare-gamma.vcf` are a ready-made trio for the compare feature.

See **ARCHITECTURE.md** for the internal contact data model, module map, and
an honest list of where this build deviates from the original spec and why
— read that before making changes, especially to `src/lib/`.

## What v0.9.1 does

- The **Compare** dialog now has a **Compare contacts** tab that compares any two open files.
- It reports how many contacts are in both files, only in the first, and only in the second — using the same matching rules as the cleanup feature.
- Each matched pair shows why it matched (same UID, same email, same name and phone, or name only) and whether the contacts are identical or how many fields differ.
- Expand any contact for a field-by-field table. Differing rows are highlighted, missing values show `—`, and reordered phone/email/URL lists are not treated as differences.
- Matching is one-to-one, so duplicate contacts line up with duplicates instead of collapsing onto one contact or inflating the counts.
- A filter box narrows all three lists. Comparison is read-only: neither file is changed.

## What v0.9.0 does

- **Compare** button in the toolbar (shown when 2+ files are open) opens a plain-language **Clean up a file** dialog.
- Pick the file to clean (for example Alpha), then tick the files whose contacts should be removed (for example Beta). Every contact that also appears in a ticked file is removed from the result; Gamma contacts stay because Gamma is not ticked.
- This reproduces the Alpha/Beta/Gamma workflow: `Alpha − Beta` keeps Alpha's originals **and** the Gamma contacts already inside Alpha, without touching the original Alpha file.
- Matching is conservative: same UID, same email, or same name **and** phone. A matching name alone is shown as a separate, opt-in option, because it is less certain. Different UIDs never match, even if an email is shared.
- The result is a new open file such as `Alpha (cleaned).vcf` with fresh contact ids, ready to export. The dialog shows how many contacts will be kept/removed and lists the removals with the reason for each.
- `examples/compare-alpha.vcf`, `compare-beta.vcf`, and `compare-gamma.vcf` demonstrate the full workflow.

## What v0.8.0 does

- Detects contacts with no `UID` line and shows a warning banner: Nextcloud may refuse to import the file, which is a real problem with `UID`-less exports such as those from Fossify Contacts.
- Adds a ⋯ file-actions menu to each panel. **Add missing UIDs (N)** appends a unique `UID:` line to every card that lacks one, in one atomic update.
- Cards that already have a UID are left completely untouched. Repaired cards are not marked **edited**, and their original-source snapshot is not rewritten.
- Export already re-emits `unknownLines` verbatim, so the added `UID:` lines are included in the exported `.vcf, 3.0` file. No existing behavior or UI changed.
- `examples/no-uid.vcf` is a three-card fixture with no UIDs; `examples/sample.vcf` gains one card that already has a UID.

## What v0.7.1 does

- Added `npm.cmd run start`: builds the app, then serves `dist/` with `vite preview` on `http://127.0.0.1:4173`.
- The preview server is bound to `127.0.0.1` only, with `strictPort` enabled, so it is unreachable from other devices on the network.
- Added `start.cmd` for double-click launching from the project folder.
- Verified the production build makes no runtime network calls and works fully offline. No UI or behavior changes.

## What v0.7.0 does

- **New file** button in the toolbar creates an empty open file (auto-named `untitled.vcf`, `untitled-2.vcf`, ...) and switches to it — drag or batch-add contacts into it from any other open file exactly as you would between two loaded files.
- **Export (.vcf, 3.0)** button on every panel downloads that file's current contacts as a real vCard 3.0 file: forced `VERSION:3.0`, uppercased `TYPE=` params, proper `\,` `\;` `\\` `\n` escaping, and line folding at 75 characters.
- Any property the app doesn't have a field for — `PHOTO`, `BDAY`, `CATEGORIES`, `UID`, anything — is preserved verbatim from import through export rather than silently dropped, even though there's no UI to edit it. This closed a real gap: earlier versions kept this data in the "Show original source" snapshot but would have dropped it forever on export.
- Fixed a real bug the writer's own round-trip check caught: hand-parsed fields (phone/email/address/custom) were never unescaping `\,` `\;` `\\` `\n` on read, so a value containing a literal comma or semicolon came out slightly wrong. Fixed in the parser; verified by re-parsing this app's own export.
- `npm run verify` runs a permanent regression script (`scripts/verify-core-logic.mjs`, 39 checks) against the parser, writer, and every file-state operation — no browser needed. Run it after changing anything in `src/lib/`.

## What v0.6.0 does

- Checkbox on every contact row, plus a "select all visible" checkbox in the panel header (respects the current filter — selecting-all only selects what's shown, without losing a selection made under a different filter).
- Selecting one or more contacts shows a batch bar: **Remove**, **Add to…** (copies the selection into another open file, chosen from a dropdown — works in tabs mode too, unlike drag), **Edit field…**, and **Clear**.
- **Edit field…** opens a small dialog to set Full name / Organization / Title / Note to one value across every selected contact in one go. It overwrites rather than merges, and says so. Fields you didn't target — including custom `X-` fields — are untouched, same guarantee as single-contact editing.
- Dragging a selected contact now drags the **whole selection**, not just the row under the cursor — copy, move, and ask-each-time all handle a multi-contact drop the same way they handle one (the confirm dialog says "3 contacts" instead of naming one).
- Batch remove/add/move clear the selection afterward so old checkmarks don't linger on contacts that already left.

## What v0.5.0 does

- Expand a contact and click **Edit** to change any field inline: name parts, org, title, nickname, note, and every phone/email/URL/address — each of those supports adding or removing entries, not just editing one value.
- Custom `X-` fields are editable too, and can be added or removed; keys are normalized to start with `X-` on save so they stay valid.
- Fields you never touch — including custom fields you don't open — pass through unedited; editing one field never drops another.
- Saving doesn't rewrite the "original source" snapshot (used by "Show original source"): that stays exactly what was in the file when it was opened, and the contact gets a small **edited** badge so it's clear the fields above no longer match that snapshot. A real vCard writer/re-serializer is v0.7.0's job, once there's export to build it for.
- Empty rows (an "Add" click with nothing typed in) are dropped silently on save rather than left as clutter; an address only counts as empty if every one of its sub-fields is blank.

## What v0.4.0 does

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

Not yet built: editing, drag-and-drop transfer, batch operations, settings, new-file creation/export. Those are v0.3.0 onward per the build order.

## Parser note

`cozy-vcard` is used for the fields it handles well (FN, N, ORG, TITLE, NOTE — including quoted-printable/charset decoding). Testing showed it silently drops any `TEL`/`EMAIL`/`URL` line with no `TYPE` parameter (e.g. a bare `TEL:555-1234`) and drops all `X-` custom lines outright. Since the project's requirement is "never silently drop a field," `src/lib/vcard-parser.js` parses those four groups directly from the raw, unfolded lines instead and only leans on `cozy-vcard` for the simple fields it doesn't mishandle.

## Structure

```
ARCHITECTURE.md      # internal data model, module map, spec deviations — read first
src/
  lib/
    vcard-parser.js   # raw-line + cozy-vcard hybrid parser -> internal contact model
    vcard-writer.js    # internal contact model -> vCard 3.0 text (escaping, folding)
    file-state.js      # svelte store: files, layout, selection, copy/move/ask-drop, batch ops, edits, missing-UID repair, file creation
    contact-identity.js # shared "same contact" rules: UID/email/phone/name normalization and matching
    compare.js          # pure file-cleanup and contact-comparison logic
    settings.js         # localStorage-backed settings (drag action, room to grow)
    download.js          # browser file-save helper (kept out of file-state.js on purpose)
    id.js              # shared id generator
  components/
    Toolbar.svelte      # open/new-file controls, file chips, layout toggle, settings gear
    Settings.svelte     # drag-action popover
    DropConfirm.svelte  # "ask each time" confirmation dialog (single or bulk)
    FilePanel.svelte    # per-file list + filter; selection bar; export button; file-actions menu; SortableJS drop target/source
    ContactRow.svelte   # one contact row; checkbox, drag handle, expandable detail, edit toggle
    ContactEditor.svelte # inline field editor, mounted inside a row while editing
    BatchEditModal.svelte # set one field across every selected contact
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
```
