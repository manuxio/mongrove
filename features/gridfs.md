---
title: GridFS buckets
slug: gridfs
status: implemented
area: gridfs
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# GridFS buckets

## Summary

A **GridFS tab** per bucket lists its files with search, sort and pagination, previews
images, text and JSON, plays audio and video (with seeking), and downloads, uploads,
renames and deletes files. It works the same in the desktop app and in server mode.
Mockup: [`08-gridfs.png`](../docs/mockups/08-gridfs.png). Scope: PROJECT.md §9.

## Problem

Files stored in GridFS (call recordings, attachments, exports) cannot be looked at with a
collection query: `<bucket>.files` only shows the file documents and `<bucket>.chunks` binary
pieces. Users need to find a recording by name or metadata, listen to it, and save it to
disk, without writing driver code.

## User experience

### Opening

- In the tree, **GridFS buckets (N)** lists the buckets of a database. Double-click (or
  Enter, or *Open bucket* in the context menu) on a bucket opens a GridFS tab. If a tab
  on the same bucket is already open it is activated instead.
- The command palette (Ctrl+K) lists the buckets of the loaded databases next to the
  collections ("GridFS bucket in database — connection"); choosing one opens the tab.
- Tab title: `GridFS: <bucket>`. Breadcrumb: `Connection (host:port) › database ›
  GridFS buckets › bucket`. The action bar shows the number of files in the bucket and
  their total size.
- The tab follows the same rules as the other tabs: session restore (search, sort and page
  size are kept), drag to another window, close actions ("tabs of other collections"
  treats the bucket as its `<bucket>.files` collection), read-only lock, workspace tint and
  warning bar. Dropping a database or collection does not close GridFS tabs (an emptied
  bucket just lists no files).

### Toolbar

- **Filename** search field and a **Contains / Regex** switch. *Contains* is a
  case-insensitive substring; *Regex* is a MongoDB regular expression, as typed.
- **Metadata query** field in shell syntax, like the Query field of a collection tab
  (`{ "metadata.customerId": 20117 }`, `{ contentType: /^audio/ }`). It filters the file
  documents of `<bucket>.files`, so any of their fields can be used.
- **Uploaded** select: any time, last 24 hours, last 7 days, last 30 days, last year.
- **Search** (Enter in any field also searches), **Refresh** (also F5 with the focus in the
  tab).
- On the right: the selection count, **Download** (one or more selected files),
  **Upload…**, **Delete…** and the lock button. Upload and delete need the tab unlocked
  (and write access in server mode); they are disabled with a tooltip otherwise.

### File list

- Columns: selection checkbox, play button (for audio and video files), **Filename**,
  **Size**, **Type** (the `contentType` field, else `metadata.contentType`, else guessed
  from the file extension, shown in italics when guessed), **Uploaded** and **Metadata**
  (a compact one-line view of the `metadata` sub-document).
- Clicking a column header sorts by it (filename, size, type, upload date); clicking again
  reverses the order. Default: newest upload first.
- Pagination: page size (from Settings › Query › page size, changeable below the list),
  previous / next, and "Files X to Y of N" in the action bar (N is counted after each
  search).
- Clicking a row selects it and shows it in the **detail panel**; the checkbox column (and
  Ctrl/Shift-click) selects several files for download or delete. A header checkbox selects
  the whole page.
- Empty states: "No files in this bucket" and "No files match the search".

### Detail panel

- Filename, size, type, upload date, chunk size, md5 (when the file document has one) and
  aliases (when present).
- **Preview**:
  - images (PNG, JPEG, GIF, WebP, BMP, AVIF, SVG, ICO): shown fitted to the panel;
  - audio (WAV, MP3, OGG, FLAC, AAC/M4A, WebM, Opus): an audio player with play/pause,
    position, seeking and volume (the browser's own controls); the play button of the list
    starts it too;
  - video (MP4, WebM, OGG): a video player with seeking;
  - text and JSON (and CSV, XML, YAML, logs, source code): the first 256 KiB as text; JSON
    is pretty-printed when it parses; a notice says when the file was cut;
  - anything else (including PDF, see Alternatives): "No preview for this type" and the
    Download button.
  Formats Chromium cannot play show the player's error and a hint to download the file.
- **File document**: the whole document of `<bucket>.files` in the read-only tree view used
  by the results (Key / Value / Type), so `metadata` can be expanded and copied.
- Buttons: **Download**, **Rename…**, **Delete…**, **Copy _id**.

### Download

- Desktop: one file opens a native *Save as* dialog with the file name; several files open
  a folder picker and are saved there (a name that already exists gets ` (1)`, ` (2)`…).
  The data is streamed from MongoDB to disk with a progress bar (bytes, current file) and a
  **Cancel** button; a cancelled download removes the partial file.
- Server mode: the browser downloads the file (its own progress and cancel). Several
  files start one download each.

### Upload

- Desktop: **Upload…** opens a native open dialog (several files allowed). Each file is
  streamed into the bucket with its name, a content type guessed from its extension
  (`metadata.contentType`) and a progress bar with **Cancel**; a cancelled upload removes
  the chunks already written.
- Server mode: the browser's file picker; each file is sent to an upload route with a
  progress bar and Cancel. Files above the server limit are refused before sending.
- After an upload the list is refreshed.

### Rename and delete

- **Rename…** asks for the new file name (`GridFSBucket.rename`). It needs the tab unlocked.
- **Delete…** asks for confirmation ("Delete 3 files from bucket recordings?"), listing
  the first names. On connections with typed confirmation the bucket name must be typed.
  Deletion removes the file document and its chunks (`GridFSBucket.delete`).

## Behaviour details

- A bucket is the pair `<bucket>.files` / `<bucket>.chunks` (see the tree). The tab works
  even when `<bucket>.files` is empty.
- Filename search, metadata query and upload date are combined with `$and`. An invalid
  metadata query shows the parser error under the field, like the Query field, and does
  not run. An invalid regular expression shows the server's error.
- Listing uses `find` on `<bucket>.files` with sort, skip and limit (one extra document
  tells if there is a next page); the count uses `countDocuments` with the same filter.
  Both use the query timeout of Settings (or the connection's).
- The total number of files and their size in the breadcrumb come from one `$group` on
  `<bucket>.files` (with the timeout); when it fails or times out they are not shown.
- File ids can be any BSON type (ObjectId, string, number…); they cross IPC as canonical
  EJSON and are never converted to strings.
- `length` may be stored as Int32, Int64 or Double: it is read as a number for display.
- Text preview reads at most 256 KiB (never the whole file). A file whose first bytes
  contain NUL characters is treated as binary (no text preview).
- Media playback streams the file with HTTP-style **Range** requests, so seeking jumps to
  the right chunk without reading the file from the start.
- Selection is kept per page; changing page, search or sort clears it.
- Limits: at most 1,000 files per delete or download request; at most 100 files per upload
  dialog.

### Media and download streaming

- **Desktop**: a privileged custom protocol `mongrove-media://` (registered as standard,
  secure and *streaming*, so `<audio>` / `<video>` can seek). The renderer asks main for a
  link to a file (`gridfs:createLink`); main returns `mongrove-media://file/<token>`, where
  the token is 32 random bytes that map, in main only, to connection, database, bucket and
  file id. Unknown or expired tokens get 404. Tokens expire after 1 hour without use (each
  request extends them), and at most 2,000 are kept (oldest dropped first).
- **Server mode**: `GET /api/gridfs/<token>` (and `HEAD`), with the same tokens created
  over the WebSocket (`gridfs:createLink`, read access to the connection). The route
  checks, on every request: a valid session cookie; that the token was created by the
  same user in the same session; that the user still has access to the connection and has
  it open. It answers `200` or `206 Partial Content` with `Accept-Ranges: bytes`,
  `Content-Range`, `Content-Length`; an unsatisfiable range gets `416`.
- Responses carry `Content-Security-Policy: sandbox; default-src 'none'`,
  `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`. Media links
  are served `inline` only for image, audio and video types (any other type is sent as
  `application/octet-stream`); download links are `attachment` with the file name
  (RFC 6266 / 5987 encoding, so no header injection and no path in the name).
- **Uploads in server mode**: `gridfs:createUploadLink` (write access) returns a one-time
  `POST /api/gridfs/<token>` URL valid for 10 minutes, bound to the session, with the file
  name and content type. The request must be same-origin (CSRF check), the body is
  streamed into the bucket, and the upload is aborted (chunks removed) if the client
  disconnects or the body grows past the limit (`MONGROVE_GRIDFS_MAX_UPLOAD_MB`, default
  1024 MB; `413` when exceeded). Access is checked again when the request arrives.

## Translations

New namespace `gridfs` (`src/shared/locales/<language>/gridfs.json`): tab title, toolbar,
columns, detail panel, preview states, transfer progress, dialogs and empty states. New
error codes in `errors.gridfs.*`: `fileNotFound`, `confirmationRequired`, `tooLarge`,
`filenameRequired`, `notAvailable`, `uploadFailed`, `transferNotFound`. Main-process texts
(save/open dialog titles) use the same namespace. Not translated: file names, content
types, field names of the file document.

## Safety

- Delete, rename and upload change data: they need the tab unlocked, write access in
  server mode, and delete asks for confirmation (typed bucket name on connections with
  typed confirmation, also enforced in main).
- Media and download links are capability tokens that never leave the user's own window
  (desktop) or session (server mode), expire, and are re-checked against the user's access
  on every request; revoking access stops playback and downloads at the next request.
- Uploads are size-limited in server mode and stream without buffering whole files.
- Load: listing is paginated and uses the query timeout; previews read at most 256 KiB;
  media is streamed by range; nothing reads a whole file into memory.

## Data and compatibility

- File ids and file documents keep their BSON types (canonical EJSON over IPC).
- Uploads write `metadata.contentType` (the deprecated top-level `contentType` is still
  read when present).
- No new settings file; no migration. Works with any MongoDB version supported by the
  driver.

## Implementation notes

- Main: `src/main/services/gridfs/` — `GridFsService` (list, count, stats, text preview,
  range streams, upload, delete, rename), `GridFsLinks` (token registry), `media-http.ts`
  (Range parsing and response headers shared by the Electron protocol and the server
  route) and `transfers.ts` (desktop download/upload to and from files with progress and
  cancel). `src/main/gridfs/media-protocol.ts` registers `mongrove-media://`.
- IPC: `gridfs:*` channels and the `gridfs:transfer` progress event
  (`src/shared/ipc-contract.ts`); validators in `src/main/ipc/gridfs.ts`.
- Server: `src/server/gridfs/` — the HTTP route and the server-mode handlers; channel
  policies: read for list / count / stats / preview / links, write for upload links,
  delete and rename; the desktop-only transfer channels are `denied`.
- CSP: the desktop page adds `mongrove-media:` to `img-src` and `media-src`; the server
  adds `media-src 'self'` (same origin).
- Renderer: `src/renderer/src/features/gridfs/` (tab view, toolbar, file table, detail
  panel, previews, transfers, dialogs), tab kind `gridfs`.
- No new dependency.

## Tests

- Unit (mongodb-memory-server): listing with filename (contains / regex), metadata query,
  upload date, sort and pagination; count and stats; text preview with truncation and
  binary detection; range streams; upload, delete (with typed confirmation), rename;
  desktop transfers with progress and cancel.
- Link registry: expiry, sliding renewal, capacity, ownership.
- Range parsing and media responses (200, 206, 416, HEAD, content types, disposition).
- Server route: authentication, session binding, access revocation, Range, upload with
  size limit and CSRF check; channel policy matrix.
- Renderer: tab snapshot of the new kind, content-type guessing, file summaries.
- Manual: Electron app and server mode against a real MongoDB (image preview, audio
  playback with seeking, download).

## Alternatives considered

- **Bytes over IPC / blob URLs** for media: simple but loads the whole file into memory and
  cannot seek in long recordings. Streaming with Range is needed for audio.
- **A local HTTP server** in the desktop app: works, but opens a port; the custom protocol
  stays inside Electron.
- **PDF preview**: Chromium's PDF viewer needs plugins enabled and frames from the media
  scheme, which the strict CSP and sandbox forbid; a PDF.js dependency was not wanted for
  this feature. PDFs are downloaded instead.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-18 — the media server reads the Range header in linear time and ignores headers over 200 characters (@manuxio)
