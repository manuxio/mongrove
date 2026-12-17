---
title: Import and export (JSON, NDJSON, CSV, BSON, Excel) with background jobs
slug: import-export
status: implemented
area: import-export
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Import and export (JSON, NDJSON, CSV, BSON, Excel) with background jobs

## Summary

Export a collection (optionally filtered by a query), several collections, whole databases
or any result view (query tab, aggregation editor, SmartShell) to JSON, NDJSON, CSV,
mongodump-compatible BSON or Excel workbooks (`.xlsx`), optionally compressed with gzip or
in a zip file; import JSON, NDJSON, CSV and BSON files (also gzipped, or inside a zip file)
into a collection with insert, upsert or drop-and-insert modes. Every transfer runs as a background **job** with
progress, rate, ETA and cancel (PROJECT.md §8, mockup `docs/mockups/09-export.png`).

## Problem

Moving data in and out of MongoDB today means leaving Mongrove for `mongoexport`,
`mongoimport`, `mongodump` and `mongorestore`, remembering their flags, and getting no
progress or per-document error report. In server mode there is no command line at all.

## User experience

### Entry points

- **Side tree context menu**: *Export…* and *Import…* on a connection, a database and a
  collection (not on system collections; *Import…* not on views). The export dialog opens
  with the node preselected as source: the collection, every collection of the database, or
  (connection) nothing selected yet.
- **Result views**: an *Export…* button in the result toolbar of the query tab, of the
  aggregation editor's result and of a SmartShell result. The source is the result: the
  query tab's filter / projection / sort / skip / limit, the aggregation pipeline (enabled
  stages and options), or — for SmartShell — the documents shown.
- **Command palette** (Ctrl+K): *Export…*, *Import…* (for the active tab's collection) and
  *Show jobs*.

### Export dialog (mockup 09)

Title *Export*, with an *Export / Import* switch when opened on a collection. A step list on
the left (*Source*, *Format and fields*, *Destination*, *Review and run*) and a **source
summary** box under it (connection › database › collection, the query, the estimated number
of documents).

1. **Source**
   - From the tree: a checklist of the databases' collections (the clicked database's
     collections checked; from a connection, choose the databases and collections). Views
     can be exported (their documents); system collections are not listed.
   - For one collection: an optional **Query**, **Projection**, **Sort**, **Skip** and
     **Limit** in shell syntax, prefilled from the query tab when opened from it.
   - From a result view: *Whole result* (default: the query or pipeline is run again on the
     server and streamed, not only the page on screen) or *This page only* (the documents
     on screen). SmartShell results export the documents shown (running the code again
     could have side effects).
2. **Format and fields**: five cards — *JSON array* (Extended JSON, one file), *JSON Lines*
   (one document per line), *CSV* (for Excel and reports), *BSON* (mongorestore
   compatible), *Excel* (workbook, `.xlsx`; export only).
   - JSON / JSON Lines: *Extended JSON mode* — **Relaxed** (readable numbers and dates,
     default) or **Canonical** (every BSON type explicit, exact round trip); *Pretty print*
     (JSON array only).
   - CSV: the **field list** (sampled from the collection, *Scan more docs* samples 1000),
     all checked; sub-document fields as dotted paths (`caller.number`) when **Flatten
     subdocuments** is on, arrays always one cell. **Delimiter** (comma, semicolon, tab,
     pipe), **Header row**, **Dates** (ISO 8601 UTC or epoch milliseconds).
   - Excel: the same **field list** as CSV and **Flatten subdocuments**; a hint says which
     types become Excel values and that a full sheet continues on a new one. CSV's
     *Delimiter*, *Header row* and *Dates* do not apply (a header row is always written,
     dates are Excel dates).
   - BSON: *Write metadata* (`<collection>.metadata.json` with indexes and options).
   - Every format: **Compression** — *None* (default), *gzip (.gz)* or *zip (.zip)*. Excel
     offers *None* and *zip* only (a workbook is already a zip file; a hint says so), and
     switching to Excel turns a chosen gzip into *None*.
   - A **Preview** of the first three documents in the chosen format, produced by the same
     writer that runs the export.
3. **Destination**
   - Desktop: one file (save dialog) for a single source; for several collections either a
     **folder** (`<folder>/<database>/<collection>.<ext>`, the mongodump layout) or a
     **zip file** with the same layout. With *zip* compression a single source is saved as
     `<collection>.zip` holding `<collection>.<ext>` (and, for BSON with metadata,
     `<collection>.metadata.json` next to it); several collections always go to the zip
     file or folder chosen above, and gzip with several files keeps one `.gz` per file
     (none inside a zip file).
   - Server mode: the result is prepared on the server and **downloaded** by the browser
     (a zip when the export has more than one file or zip compression is chosen).
4. **Review and run**: a summary; *Export* starts the job and closes the dialog. The footer
   says *Large exports run in the background; you can keep working.*

### Import dialog

- **File**: desktop: *Choose file…* (open dialog); server mode: a file picker that uploads
  the file to the server with an upload progress bar. The format is detected from the
  extension (`.json`, `.ndjson` / `.jsonl`, `.csv` / `.tsv`, `.bson`, each optionally
  `.gz`) and can be changed.
- **Zip files** (`.zip`, detected by content like gzip): the zip's importable entries are
  those with one of the extensions above (not `.metadata.json`, folders or `__MACOSX/`). One
  entry is imported at once: when there is only one it is used; with several, a *File in
  the zip* select lists them and *Import* stays disabled until one is chosen. The entry's
  name gives the format. A zip with more than 10,000 entries is refused as unreadable, and
  at most 1,000 importable entries are listed. BSON: an optional metadata file (desktop: found automatically
  next to the `.bson` file; server mode: a second picker) to restore the indexes.
- **Target**: database and collection (prefilled from the clicked node; a new name creates
  the collection).
- **CSV options**: *Delimiter* (auto-detect, comma, semicolon, tab, pipe), *First row has
  field names*, *Types*: **Keep text** (every value a string) or **Detect types** (numbers,
  booleans, `null`, ISO dates, 24-hex ObjectIds, `{…}` / `[…]` cells read as Extended
  JSON), *Skip empty cells*. Dotted header names (`caller.number`) build sub-documents.
- **Mode**: **Insert** (default), **Upsert** (replace documents matching the key fields,
  insert the others; key fields default to `_id`, editable as a comma-separated list),
  **Drop collection, then insert** (danger).
- **On error**: *Continue* (default; failed documents are listed) or *Stop at the first
  error*.
- A **preview** of the first five documents as they will be inserted (with their types);
  for a zip with several files it asks to choose one first.
- *Import* starts the job.

### Jobs

- A **Jobs** indicator in the status bar (left) appears while jobs exist: a spinner and
  *N running* while something runs, otherwise the number of finished jobs. Clicking it opens
  the **Jobs popover**: one row per job, newest first, with kind and format, the source or
  target, a progress bar (determinate when the total is known), documents, bytes, rate and
  ETA, and *Cancel*. Finished rows show the outcome (documents written, inserted / upserted /
  failed, files; Excel: the number of sheets when more than one and the cells cut to
  32,767 characters, shown as a warning), the first document errors (*Show errors*),
  *Download* (server mode) and *Dismiss*. *Clear finished* removes every finished row.
- A **notification** appears at the bottom right when a job finishes (done, failed or
  cancelled), with *Show* (opens the popover) and, in server mode for exports, *Download*.
- Several jobs can run at the same time; the interface stays responsive.
- When an import finishes (done, partly failed, failed or cancelled after writing some
  documents), every open query tab of the imported collection in that window reads its
  shown page again, as after a bulk change: same query, page and page size; a known total
  is forgotten and never counted again on its own (features/manual-count.md). A tab with
  pending inline changes is not reloaded (that would lose them; it is refreshed by hand
  after *Commit* or *Discard*), nor one whose query is running or that shows nothing yet.

## Behaviour details

- **Streaming everywhere**: documents are read with a cursor (`batchSize` 1000) and written
  one by one; imports read the file as a stream and write in batches of 1000 documents
  (or 8 MiB). Nothing loads a whole collection or file in memory.
- **Export of a query**: `find(filter, { projection, sort, skip, limit })`; of an
  aggregation: the enabled stages (`$out` / `$merge` refused) with the editor's options;
  read preference of the tab when given.
- **Totals**: exports show a total when it is cheap to know (`estimatedDocumentCount`
  without a filter, a `countDocuments` limited to 5 s otherwise, the number of documents
  for *This page only*); imports use the file size (bytes read). Rate is a moving average;
  ETA is shown only with a total.
- **JSON**: `[`, documents separated by `,` and a newline, `]`; *pretty* indents by 2.
  **NDJSON**: one document per line, `\n`.
- **CSV values**: strings as they are; numbers (`Int32`, `Long`, `Double`, `Decimal128`) as
  their decimal text; booleans `true` / `false`; `null` and missing fields empty; dates per
  the *Dates* option; `ObjectId` as 24-hex; UUID binaries as the UUID text, other binaries
  as base64; regular expressions as `/pattern/flags`; arrays, sub-documents (when not
  flattened) and the remaining types (Timestamp, MinKey, MaxKey, Code…) as relaxed Extended
  JSON text. Quoting follows RFC 4180 (cells with the delimiter, quotes or line breaks are
  quoted). With no field list (results of a pipeline or a shell), fields are taken from the
  first 100 documents, in order of appearance. Files are UTF-8 without a BOM.
- **Excel values** (one row per document, the columns chosen as for CSV — the field list,
  or the paths of the first 100 documents in order of appearance, flattened or not):
  - `Int32` and `Double` are numbers (`NaN` and infinities are text: Excel has none).
  - `Long` and `Decimal128` are numbers only when Excel keeps them unchanged: at most 15
    significant digits (Excel's precision) inside the range of normal doubles; otherwise
    they are **text** with their exact decimal value (`9007199254740993`), never a rounded
    number.
  - Booleans are Excel booleans; `null` and missing fields are empty cells.
  - Dates are Excel dates (serial numbers, format `yyyy-mm-dd hh:mm:ss.000`) of the **UTC**
    date and time (Excel has no time zones; the value shown is the UTC wall clock). Dates
    Excel cannot show (before 1900-03-01, after 9999-12-31, or invalid) are ISO 8601 text.
  - Strings, `ObjectId`, UUID / other binaries, regular expressions, arrays,
    sub-documents (when not flattened) and the remaining types are text, exactly as in
    CSV.
  - Header row: the field paths, **bold**, **frozen** (the view scrolls under it), with an
    **autofilter** over the sheet's data. Column widths are estimated from the header and
    the first 100 documents (8 to 60 characters).
  - Worksheets are named after the collection (`[]:*?/\` become `_`, at most 31
    characters; `shell` for SmartShell results).
- **Excel limits**:
  - **Rows**: a sheet holds 1,048,576 rows with the header; the export then continues on
    a new sheet `<collection> (2)`, `<collection> (3)`… each with the header again.
  - **Columns**: more than 16,384 columns (a sheet's maximum) fail the export at once with
    *Too many columns for an Excel sheet* — the columns are known after the first 100
    documents, so nothing long is wasted, and no data is dropped silently.
  - **Cells**: a text longer than 32,767 characters (Excel's limit) is cut and ends with
    `…`; the job counts these cells and shows the number as a warning.
- **Compression**: gzip compresses each file (`.gz`); zip writes the file(s) of the export
  into one zip archive (deflate). Gzip is never applied inside a zip.
- **BSON**: documents concatenated as written by `mongodump`; metadata file
  `{ "indexes": […], "options": {…}, "collectionName": "…", "type": "collection" | "view" }`
  in canonical Extended JSON. Gzip names the files `.bson.gz` / `.metadata.json.gz`.
- **File names**: database and collection names are made safe for every file system
  (`<>:"/\|?*` and control characters become `_`); duplicates get a `-2`, `-3` suffix.
- **Import parsing**: JSON accepts an array of documents or a sequence of documents
  (separated by whitespace or commas); every document is read as Extended JSON in canonical
  mode, so `$numberLong`, `$date`, `$oid`… keep their types and plain integers become
  `Int32` (or `Long` when larger). NDJSON reads one document per non-empty line. BSON reads
  length-prefixed documents (a document longer than 16 MiB + 16 KiB or shorter than 5 bytes
  ends the import with *Invalid BSON file*). Gzip is detected from the content.
- **Zip import**: the file is a zip when it starts with a zip signature (whatever its
  name). The central directory is read, then the chosen entry is streamed and inflated on
  the fly (CRC and sizes checked; an entry named `.gz` is gunzipped too); nothing is
  extracted to disk or loaded whole. Progress counts the entry's inflated bytes against its
  size. A BSON entry with *Restore indexes* uses the metadata file chosen, or else the
  `<name>.metadata.json[.gz]` entry next to it in the same zip. Encrypted entries and
  compressions other than stored / deflate are refused (*This file of the zip cannot be
  read*). Server mode keeps the upload size limit (`MONGROVE_MAX_IMPORT_BYTES`) of the zip
  file itself.
- **Errors per document**: a document that cannot be parsed or written is reported with its
  number (1-based) and, for line-based formats, its line; MongoDB's own message is kept.
  The first 100 errors are kept, the rest only counted. *Stop at the first error*
  ends the job as *failed* (documents already written stay written).
- **Upsert**: `replaceOne(<key fields of the document>, document, { upsert: true })` in
  bulk; a document without `_id` (key `_id`) is inserted; a document missing another key
  field is reported as an error.
- **Drop then insert**: the first batch is parsed before anything is dropped (an unreadable
  file never drops the collection); then the collection is dropped (with its indexes,
  validation rules and options) and documents are inserted.
- **Restore indexes** (BSON with metadata): after the documents, the indexes of the
  metadata file (except `_id_`) are created; failures are listed but do not fail the job.
- **Cancel**: the job stops at once (cursor closed, file stream destroyed); a cancelled or
  failed export deletes its partial output; an import keeps the documents already written
  and reports how many.
- **Jobs** live in memory: they are not restored after a restart. Finished jobs stay until
  dismissed (at most 50 finished jobs are kept, oldest first removed). At most 4 jobs run at
  once per user; a fifth is refused with *Too many jobs are running*.

## Translations

New namespace `importExport` (dialogs, jobs popover, notifications, menu and palette
labels) and error codes under `errors:importExport.*`. Format names (JSON, NDJSON, CSV,
BSON, Excel), Extended JSON, gzip, zip, file extensions, database, collection and field
names are not translated. Excel worksheet names are the collection's (not translated); the
cut-cell mark is `…`.

## Safety

- **Import writes**: in server mode it needs write access to the connection (export needs
  read access). In the tree, *Import…* follows the database-changes lock of
  features/database-management.md: disabled on connections opened read-only until *Unlock
  database changes*; from a tab, disabled while the tab is locked.
- **Drop then insert** is destructive: the dialog asks for confirmation; on connections with
  typed confirmation the collection name must be typed, and main checks it again.
- **Load**: exports read with the connection's read preference (or the tab's); a full
  export of a large collection is a collection scan, which the dialog's estimated count
  makes visible. Cancel kills the cursor.
- **Desktop files**: main only writes and reads paths the user picked in a native dialog
  during this session (a path sent by the renderer without a dialog is refused).
- **Server files** (see Implementation notes): uploads and downloads go through
  authenticated HTTP routes bound to the signed-in user; file names on disk are random ids,
  never user input; temporary files are deleted after use and expire after one hour.
  A user receives at most two uploads at once, and their bytes count together against the
  upload size limit (parallel uploads cannot exceed it).
- **Metadata files** (BSON indexes) are read in memory only up to 16 MiB, checked before
  reading and while inflating a gzipped one (a gzip bomb stops at the limit).

## Data and compatibility

- **BSON types**: JSON / NDJSON in canonical mode and BSON keep every type exactly (round
  trip tested: ObjectId, Int32, Long, Double, Decimal128, Date, Binary / UUID, regular
  expression, Timestamp, MinKey, MaxKey, nested arrays and documents). Relaxed mode, CSV
  and Excel are lossy by design (numbers become JSON numbers; CSV is text; Excel keeps
  numbers, booleans and dates and writes the other types as text). Excel never rounds a
  `Long` or `Decimal128`: values Excel cannot hold exactly are text.
- Excel files are SpreadsheetML (Office Open XML) workbooks, read by Excel, LibreOffice,
  Google Sheets and other spreadsheet programs. Excel files are export only.
- Zip files use ZIP64 records when needed (an entry, the archive or an offset past 4 GiB,
  or more than 65,534 entries), which current zip tools and spreadsheet programs read.
- The BSON export is readable by `mongorestore`; `mongodump` output is importable.
- No new settings, no new files in the app data folder. Server mode stores temporary files
  in `<data dir>/transfers/` (emptied at start).
- New server variable `MONGROVE_MAX_IMPORT_BYTES`: largest uploaded import file (default
  1 GiB).

## Implementation notes

- `src/main/services/import-export/`: format writers (`writers/`), readers (`readers/`),
  CSV value formatting and type inference, a small streaming zip writer (deflate, data
  descriptors, ZIP64 when needed; no dependency; its thresholds can be lowered in tests),
  the Excel writer (`xlsx-writer.ts`, `xlsx-values.ts`), the zip reader of imports
  (`zip-reader.ts`), `ExportService`, `ImportService`, and the
  `JobManager` (jobs registry: ids, owners, throttled progress events every 250 ms, cancel
  through `AbortController`, finished-job retention).
- IPC: `importExport:*` (export, import, previewExport, previewImport), `jobs:*` (list,
  cancel, dismiss) and events `jobs:changed` / `jobs:removed`; `dialog:saveFile` and
  `dialog:openDirectory`, plus the `data` file kind for `dialog:openFile`. Path grants for
  dialog-chosen paths live in main.
- Server mode: `TransferStore` (`src/server/transfers/`) with `POST /api/transfers/upload`
  (session cookie, same-origin check, streamed to disk with a size limit, per-user) and
  `GET /api/transfers/download/<token>` (session cookie, owner check, random 256-bit token,
  `Content-Disposition: attachment`). Policies: export and its preview need read access,
  import needs write access, jobs are per user.
- Renderer: `features/import-export/` (export and import dialogs, jobs store, status-bar
  indicator, popover, notifications, menu items).
- Uses `csv-parse` (import) and `csv-stringify` (export), already dependencies.
- **Excel writer**: written in Mongrove on top of the zip writer, without a dependency. It
  streams SpreadsheetML: `[Content_Types].xml` (worksheets are the default `.xml` type, so
  the number of sheets need not be known first), styles, then each worksheet as a deflated
  zip entry written row by row with inline strings (no shared-strings table in memory),
  then `xl/workbook.xml` and its relationships. Text is XML-escaped and characters XML 1.0
  forbids are written as OOXML `_xHHHH_` escapes. `exceljs` (the usual choice) was
  rejected: last release 4.4.0 in October 2023, `npm audit` reports 8 vulnerabilities in
  its tree (2 high, through `unzipper`, `archiver`, `uuid`), it pulls about 480 packages,
  and its streaming writer does not wait for the output to drain. Other streaming writers
  either depend on the same vulnerable `archiver` or lack styles, frozen panes and
  autofilters.
- **Zip reader**: `yauzl` 3.4.0 (MIT, no audit findings, one small dependency): reads the
  central directory (ZIP64 included) and streams one entry with CRC and size checks.
- IPC: no new channel. `ExportOptions.compression` (`none` / `gzip` / `zip`) replaced the
  boolean `gzip` (main still reads `gzip: true` / `false` from an older client as
  `gzip` / `none`; the dialog's options are not stored anywhere, so there is nothing else
  to migrate). `ImportRequest.entry` and `ImportPreviewRequest.entry` choose a zip entry;
  `ImportPreviewResponse.entries` / `entry` list them. `JobResult.sheets` and
  `truncatedCells` report Excel exports.

## Tests

- Unit tests against `mongodb-memory-server`: every format round trip with all BSON types
  (also gzipped and zipped), CSV formatting and type inference, Excel cells (types, dates,
  digits, escapes, names), Excel workbooks read back with an independent zip reader and a
  strict XML parser (header style, frozen row, autofilter, widths, sheet split and cell
  cut with lowered limits, too many columns, cancel), ZIP64 with lowered thresholds
  checked with `yauzl` and Windows' `bsdtar`, zip imports (one entry, a chosen entry,
  BSON indexes from the same zip), upsert and drop modes with typed confirmation, stop /
  continue on errors, restore indexes, cancel in the middle of a 50 000-document export and
  import, gzip, zip layout; the job manager (throttling, ownership, limits); path grants;
  server routes (authentication, owner checks, size limit, CSRF, expiry).
- Manual / Playwright run of the built app and of server mode (download and upload).

## Alternatives considered

- **Running `mongoexport` / `mongodump` binaries**: not bundled, platform specific, no
  per-document progress; rejected.
- **Sending file contents over IPC / WebSocket**: would load whole files in memory and
  block the socket; replaced by files written by main (desktop) and HTTP transfer routes
  (server).
- **Re-running SmartShell code for a full export**: shell code can have side effects; the
  documents shown are exported instead.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — Excel (`.xlsx`) export: typed cells, header, sheet split and cell limit
- 2026-12-16 — Compression choice (none / gzip / zip) for every format, ZIP64 in the zip
  writer, import of a file inside a zip
- 2026-12-17 — cancelling a zip or Excel export no longer leaves an unhandled stream error behind
  (compressed chunks still queued were written to the closed file) (@manuxio)
- 2026-12-17 — refused writes show the unique index and duplicated value, or the failed validation rules (features/error-states.md, *Write errors*) (@manuxio)
- 2026-12-17 — the open query tabs of the imported collection reload when the import finishes (@manuxio)
- 2026-12-17 — security limits: zips with more than 10,000 entries are refused and at most
  1,000 entries are listed; BSON metadata files are size-checked before reading and gunzipped
  with a 16 MiB output cap; server-mode uploads of one user are capped at two in flight
  sharing the size limit (@manuxio)
