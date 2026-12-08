# vCard Manager

View, edit, compare, and merge contacts from vCard (`.vcf`) files in your browser. Contact data stays on your device.

## Features

- Open multiple files in the Midnight Atlas dark interface. Switch between tabs and side-by-side panels, with controls that adapt to narrower layouts.
- Search and filter contacts, copy or move them between files, and edit details such as photos and birthdays. Manage groups and make bulk edits with undo and redo.
- Compare contacts across files, create a cleaned copy, and review and merge duplicates. Normalize phone numbers and clean up supported vendor fields.
- Scroll through large contact lists with only visible and nearby rows rendered. Imports, exports, and comparisons run in the background to keep the interface responsive.
- Import older vCard 2.1 files with improved support for legacy text encodings, phone labels, and embedded photos.

## Screenshots

![Midnight Atlas contact list with search, group filters, and export controls](docs/screenshots/midnight-atlas-contact-list.png)

*Browsing a file with 5,000 synthetic contacts.*

<details>
<summary>More screenshots</summary>

![Two vCard files open in adjacent panels, each with its own filter and export controls](docs/screenshots/side-by-side-files.png)

*Work with two contact lists side by side.*

![Contact editor with name, phone, address, note, birthday, and photo fields](docs/screenshots/contact-editor.png)

*Edit the details of a synthetic contact.*

![Contact comparison showing matches, their reasons, and less certain matches](docs/screenshots/compare-contacts.png)

*Review how contacts matched across files.*

![File cleanup dialog previewing the number of contacts to keep or remove](docs/screenshots/clean-up-file.png)

*Preview removals before creating a cleaned copy.*

</details>

## Installation

You need Node.js (20.19+ on 20.x, 22.12+ on 22.x, or 24+), npm, and a modern web browser.

Download or clone the source, then open a terminal in the project folder. Use these commands on macOS or Linux.

```sh
npm ci
npm run start
```

On Windows, use PowerShell.

```powershell
npm.cmd ci
npm.cmd run start
```

The first command installs the locked dependencies. The second builds and serves the app locally. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser. After installation, you can also double-click [start.cmd](start.cmd) on Windows.

## Usage

1. Open one or more `.vcf` files. Try [sample.vcf](examples/sample.vcf) for synthetic contacts.
2. Edit, organize, or compare your contacts.
3. Export the whole file or selected contacts as a new `.vcf` download.
4. After a full export, verify the file in your downloads before selecting **Confirm download**.

## vCard support and compatibility

Import supports vCard **2.1, 3.0, and 4.0**, with a **20 MiB limit per file**. Export supports **3.0** (default) and **4.0**. Use **Check file** to review import warnings, especially for damaged legacy files.

Only supported embedded photos are previewed. Other contact apps may handle groups, photos, birthdays, and custom labels differently. The built-in export check uses vCard Manager's own parser, so test a small export in the destination app before transferring a full address book.

## Privacy

The app processes contact files and edits in browser memory without uploads, analytics, or telemetry. It saves your drag action preference in browser storage. After dependency installation, the app can run locally without internet access.

Exports create new downloads and leave the original files intact. Export your edits before closing the app. Use synthetic contacts when sharing an example file.

## Licence and security

Released under the [MIT License](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.md) for dependency licences.

Report suspected vulnerabilities privately using the instructions in the [security policy](SECURITY.md).

See the [v0.20.0 release notes](CHANGELOG.md#v0200) and the rest of the changelog for release history.
