---
title: Paste documents
slug: paste-documents
status: implemented
area: documents
authors: ["@mongrove-maintainers"]
created: 2026-12-14
since:
issue:
pr:
superseded_by:
---

# Paste documents

## Summary

Paste one or many documents into a collection from the clipboard, whatever program they
were copied from, with a preview before anything is written.

## Problem

Moving a few documents between servers (for example from production to a test server),
or loading documents kept in a text file, means writing a script or going through an
import wizard. Pasting them should just work, whatever form the text is in.

## User experience

- **Copy** (Ctrl+C) one or more selected documents in the tree, table or JSON view, the
  document editor, SmartShell and aggregation results.
- **Paste** (Ctrl+V, or *Paste documents* in the context menu) on a collection tab, its
  results, or the collection node in the tree.
- Dropping a `.json` or `.txt` file on a collection does the same as pasting its content.
- A **Paste documents** dialog opens before anything is inserted (mockup: [`docs/mockups/16-paste-documents.png`](../docs/mockups/16-paste-documents.png)):
  - target connection, database and collection, with the environment label;
  - the clipboard text, editable, with errors underlined;
  - the list of documents found, valid ones and ones with errors;
  - how to treat existing `_id` values;
  - the *Numeric types* option;
  - a button that pastes only the valid documents.

## Behaviour details

### Copy
- The system clipboard receives plain text. Several documents are separated by a blank line.
- Text format, chosen in Settings: shell syntax (default), Extended JSON relaxed,
  Extended JSON canonical.
- Mongrove also keeps an internal copy with the **exact BSON types**. When the next paste
  happens inside Mongrove and the clipboard text has not changed, the internal copy is
  used, so Int32 / Int64 / Double / Decimal128 / Binary / UUID survive unchanged, also
  across connections.
- Context menu extras: copy as JSON array, copy value, copy key, copy field path
  (`caller.number`), copy `_id`, copy as CSV row.

### Paste: accepted input
- A single document.
- A JSON array of documents.
- Several documents separated by any mix of spaces, new lines and commas.
- One document per line (JSON Lines, `mongoexport` output).
- Shell syntax: `ObjectId()`, `ISODate()`, `new Date()`, `NumberLong()`, `NumberInt()`,
  `NumberDecimal()`, `UUID()`, `BinData()`, `Timestamp()`, `/regex/flags`, unquoted keys,
  single-quoted strings, trailing commas, `//` comments.
- Extended JSON, relaxed and canonical (`{"$oid": …}`, `{"$date": …}`, …).
- The parser never executes code (no `eval`, no `new Function`).

### Paste: errors
- Each error shows line and column in the original text.
- The user can fix the text in the dialog (the list updates live) or paste only the valid
  documents.

### Paste: `_id` handling
1. Keep, stop on the first duplicate.
2. Keep, skip documents whose `_id` already exists (default).
3. Keep, replace documents whose `_id` already exists.
4. Generate a new `_id` for every document.

Documents without `_id` always get a new one.

### Paste: numeric types
Option *Numeric types*:

1. *Keep as in the text* (default): an internal Mongrove copy keeps its exact BSON types;
   for plain text, integers become Int32 when they fit, otherwise Int64, and decimals become
   Double. `NumberLong()`, `NumberInt()`, `NumberDecimal()` and Extended JSON wrappers
   (`{"$numberLong": …}`, …) are always respected.
2. *Convert integers to Int32*: a value that does not fit in Int32 is an error for that
   document.
3. *Convert integers to Int64*.

### Paste: writing
- Batches of 1,000 with `bulkWrite` / `insertMany` and `ordered: false`; progress, cancel,
  final summary (inserted, replaced, skipped, failed with reasons).

## Safety

- Disabled while the tab is read-only; the dialog offers to unlock the tab.
- On protected connections, *Replace existing documents* requires typing the collection
  name.
- More than 10,000 documents: the dialog suggests the Import wizard instead.

## Data and compatibility

- Shell-syntax and Extended JSON parsing with `ejson-shell-parser` and `bson`.
- With *Numeric types* set to *Keep as in the text*, plain-text integers become Int32 when
  they fit, otherwise Int64; decimals become Double; explicit type wrappers are respected
  (see *Paste: numeric types*).

## Implementation notes

- `src/shared/documents/paste-parser.ts`: splits the text into documents (a scanner that
  knows strings, comments and regular expressions) and parses each one: strict JSON /
  Extended JSON by a hand-written fast path, shell syntax through `parseShellField`
  (ejson-shell-parser in Strict mode, never `eval`). Bare numbers are rewritten into explicit
  helpers before evaluation, so integers beyond 2^53 keep every digit. Shared, so the dialog
  re-parses live in the renderer.
- `src/main/services/documents/paste.ts` (`DocumentService.paste`, channel
  `documents:paste`): writes **one batch** (`insertMany` / `bulkWrite`, `ordered: false`;
  `ordered: true` for *stop on duplicates*) and returns inserted / replaced / skipped /
  failed. Typed confirmation of *Replace* is checked in main too.
- The renderer drives the batches (`features/documents/paste/paste-write.ts`): one request
  per 1,000 documents, progress after each, *Stop* between two batches. This works the same
  over Electron IPC and the server-mode socket and needs no job registry in main.
- Renderer: `features/documents/paste/` (`PasteDialog.tsx`, mounted once by
  `PasteDialogHost` in `App.tsx`; `paste-events.ts` for Ctrl+V and dropped files;
  `editor-paste.ts` for the document editor).
- Errors are listed under the text with line and column; clicking a document in the list
  selects its text in the editor (the text field has no inline underline yet).
- Dropped files: `.json`, `.jsonl`, `.ndjson`, `.txt` (or any `text/*` type), up to 64 MiB in
  total; several files are joined.
- From the tree there is no tab lock: the connection's *open read-only* default applies and
  *Unlock* lifts it for that paste only.
- Paste into the document editor: Ctrl+V in the *Fields* tab (outside an input) with exactly
  one document adds or replaces its top-level fields; an existing document keeps its `_id`.

## Tests

- Parser unit tests: every accepted input form, mixed separators, nested arrays and
  brackets inside strings, errors with correct line/column, large input (100k documents).
- Integration tests on `mongodb-memory-server` for the four `_id` options.
- End-to-end: copy from one connection, paste into another, types preserved.

## Alternatives considered

- Only accept a JSON array: simpler, but rejects most text copied from other tools.
- Paste without a preview: faster, but too risky on production servers.

## Changelog

- 2026-12-14 — first version (@mongrove-maintainers)
- 2026-12-14 — *Numeric types* option described, aligned with PROJECT.md §23 (@mongrove-maintainers)
- 2026-12-16 — implemented: tolerant parser, preview dialog, batched writes with progress, stop and summary, file drop, paste into the document editor (@manuxio)
- 2026-12-17 — refused writes show the unique index and duplicated value, or the failed validation rules (features/error-states.md, *Write errors*) (@manuxio)
