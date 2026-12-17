---
title: Bulk changes with a change builder, diff preview and typed confirmation
slug: bulk-changes
status: implemented
area: documents
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Bulk changes with a change builder, diff preview and typed confirmation

## Summary

Update or delete every document that matches a filter (`updateMany` / `deleteMany`) from a
collection, in a large editor: which documents (filter with a live count), what changes (a
visual builder of change rows, including values computed from each document's own fields,
or hand-written code), a per-document diff preview computed by the server without writing,
an optional backup file and an optional batched run with progress (PROJECT.md §13, §17).

## Problem

Changing many documents means writing an `updateMany` without seeing what it touches: a
wrong filter (or an empty one) silently changes the whole collection. The first version
of this feature had that preview but was hard to find (a chevron next to Run), offered two
one-line text fields, and showed two identical-looking trees with nothing highlighted.
Changes that depend on each document's values (`total = price × qty`, "convert this string
to a number", "if the total is over 100 then gold") needed aggregation syntax by heart.

## User experience

### Where it opens

- **Result toolbar** of a collection tab: **Update…** and **Delete…** buttons (icon and
  label) after the document actions. While the tab is read-only (its own lock or read-only
  access in server mode) they are disabled, with the tooltip *The tab is read-only: unlock
  it to change documents*.
- **Run** button's menu of the query toolbar: *Update documents…*, *Delete documents…*
  (as before).
- **Context menu of the results** (tree and table) with documents selected:
  *Update selected (N)…* and *Delete selected (N)…*.
- **Side tree**: context menu of a collection: *Update documents…* and *Delete
  documents…* (not for views and system collections; disabled like Import while the
  connection's changes are locked).
- **Command palette** (Ctrl+K) with a collection tab active that can be changed: *Update
  documents in ‹collection›…* and *Delete documents in ‹collection›…*.
- From the tree and the palette the editor opens over the collection's query tab: the
  active tab when it shows that collection, else another open tab of it, else a new one.
- With pending inline edits in the tab, opening first asks to commit or discard them (the
  tab reloads after the change).

### Layout

A full-height editor (the shared `Dialog`, size `workspace`: the window minus 16 px on each
side, at most 96 rem wide). The title is *Update documents* / *Delete documents* with
`database.collection`; for updates the header has a **Builder | Code** switch. The body has
two columns: the left one is the editing column, in numbered sections; the right one is the
**Preview**. Under 900 px of width the preview goes under the editing column. The footer
holds the status (what is still missing, or the progress of the run) on the left, **Cancel**
and the danger button **Update N documents** / **Delete N documents** on the right.

Closing the editor (Escape, the close button, a click outside, **Cancel**) after changing
something (filter, scope, changes, code, run options, typed collection name) asks
*Discard changes?* first, as the document editor does; an untouched editor, a running
change and a change that already ran close at once. The sample order and the Builder |
Code switch do not count as changes.

### 1 · Documents

- Header: the live **match count** badge: *15 documents* (spinner while counting; amber
  *All 30 documents* when the filter is empty; red *Invalid filter*). The count runs
  400 ms after the filter stops changing and the previous count is cancelled.
- With documents selected in the tab when it opened, a switch **Query filter | Selected
  (N)**: *Selected* puts `{ _id: { $in: [ … ] } }` with the selected `_id`s in the filter.
- **Filter**: a multi-line code editor (shell syntax, highlighted) that starts from the tab's
  Query, with field-name autocompletion and unknown-field warnings
  (features/field-autocompletion.md) and the parse error under it. Skip, limit, sort and
  projection of the tab are not used (the hint says so).
- Empty filter: the warning *The filter is empty: the change applies to all N documents in
  the collection.* in bold.

### 2 · Changes (updates)

**Builder** (default). One card per change row, in order; **+ Add change** adds a row
(focus goes to its field). Each row has:

- **Field**: a combo box with the collection's sampled field paths and their BSON types
  (badges, as in the autocompletion); any new field or dotted path can be typed. `_id`
  cannot be changed.
- **Operation** (the MongoDB operator is shown next to each name, untranslated):

| Operation | Arguments | Compiles to |
|---|---|---|
| Set to a value | typed value: String, Int32, Int64, Double, Decimal128, Boolean, Date, ObjectId, Null, or *Shell / EJSON* (any value, documents and arrays included) — the document editor's value parsing | `$set` |
| Set from other fields / expression | a template (below) | pipeline `$set` |
| Increment by / Multiply by | numeric typed value | `$inc` / `$mul` |
| Minimum / Maximum | typed value | `$min` / `$max` |
| Rename to | new path | `$rename` |
| Remove field | — | `$unset` |
| Set to the current date | — | `$currentDate` |
| Append to array / Add to set / Remove from array | typed value | `$push` / `$addToSet` / `$pull` |

- **Templates** of *Set from other fields / expression* ("source" defaults to the row's
  own field):

| Template | Arguments | Expression |
|---|---|---|
| Copy from field | source field | `"$source"` |
| Concatenate | list of fields and texts | `$concat` (fields through `$toString`, missing → empty) |
| Arithmetic | field or number, `+ − × ÷`, field or number; optional *round to N decimals* | `$add` / `$subtract` / `$multiply` / `$divide`, `$round` |
| Convert type | source, target (Int32, Int64, Double, Decimal128, String, Date, ObjectId, Boolean), *on error* and *on null*: fail the update, set null, keep the current value, remove the field | `$toInt`… when both are "fail", else `$convert` with `onError` / `onNull` |
| Text | upper case, lower case, trim, substring (start, length), replace all (find, replace), split (delimiter) | `$toUpper`, `$toLower`, `$trim`, `$substrCP`, `$replaceAll`, `$split` |
| Date | add / subtract N units, truncate to a unit, parse a string (format, time zone, on error) | `$dateAdd`, `$dateSubtract`, `$dateTrunc`, `$dateFromString` |
| Condition | one or more *if ‹field› ‹=, ≠, >, ≥, <, ≤, exists, is missing› ‹value› then ‹value / field / expression / keep / remove›*, then *otherwise* | `$cond` (one case) or `$switch` |
| Array | append a value, remove a value, unique values, size | `$concatArrays`, `$filter`, `$setUnion`, `$size` |
| Free expression | an aggregation expression in shell syntax, with `$field` completion | as written |

- Problems are shown on the control concerned (red border and message): missing or invalid
  field, invalid value for its type, two rows changing the same field (or a field and one
  of its sub-fields), `_id`, a positional path (`items.$`) mixed with expressions.
- **Query** panel (open by default, between the changes and the run options; also in the
  delete editor): the query that will run as mongosh code, filter and update together
  (`db.getCollection("orders").updateMany(filter, update)`, or `deleteMany(filter)`), live,
  with a badge *Update document* or *Update pipeline*, **Copy** and **Open in SmartShell** (a
  new SmartShell tab with the code, not run; only for users who can use the SmartShell).

**Code** mode: a code editor for the update document or update pipeline, validated as you
type (same rules as before, below). Switching from Builder to Code fills the editor with the
generated update. Switching back to the Builder works when the code can be shown as rows
(update operators the builder offers, without modifiers such as `$each`; or a pipeline of
one `$set` / `$addFields` stage optionally followed by one `$unset`): the rows are rebuilt
(expressions become *Free expression* rows). Otherwise the switch stays on Code and says
why (*The builder cannot show the operator $bit*).

### 3 · Run

- **Save the matched documents to a file first** (off by default): before the change, every
  matching document is written to a JSON file (an array of canonical EJSON documents, every
  BSON type kept). Desktop: a save dialog opens when the change is confirmed (cancelling it
  cancels the change). Server mode: the file is prepared on the server and downloaded by
  the browser. The change runs only after the file was written.
- **Run in batches** (off by default) with a **batch size** (default 1,000): see Behaviour
  details. Off: one single `updateMany` / `deleteMany`, as before.
- **Typed confirmation**: on connections with *Typed confirmation* on, *Type `<collection>`
  to confirm*.

### Preview (right column)

- Computed automatically 600 ms after the filter and the change are valid and stop
  changing (an older preview is cancelled), and again with the **refresh** button or
  Ctrl+Enter. Nothing is ever written.
- Header: **First | Random** sample switch (the first 5 matching documents in `_id` order,
  or a `$sample` of 5).
- Summary tiles: *Matched* (the count), *Changed in the sample* (*4 of 5*), *Fields
  touched* (the changed top-level paths), *Problems* (count of warnings and errors).
- One sample at a time with **‹ ›** buttons and *Document 2 of 5* plus its `_id`, and a badge
  (*3 changes*, *No change*, *Error*).
- **Diff**: by default only the changed fields; **Show all fields** shows the others
  muted. A changed value: old value struck through on a red background → new value on a
  green background; a type change adds an amber badge *String → Int32*; an added field is
  marked *New*, a removed one *Removed*. Nested changes are listed by dotted path.
- **Warnings** under the diff: a computed field that gives null (*total becomes null in 2
  of 5 documents*) or is missing (*total is not set in 1 of 5 documents*); a sample the
  server could not compute shows the server's error for that document (e.g. a failed
  `$convert`) while the other samples are still previewed.
- When the change cannot be previewed (Code mode with unsupported operators, see below) a
  note says why; the count still shows and the change can still run.
- Deletes: the same navigation, with every field of the document that will be deleted.

### Running and the result

- The confirm button is enabled when the tab is not read-only, nothing runs, the filter
  and the change are valid, a preview exists for the current filter, change and options,
  at least one document matched, and the typed name is right (when required).
- When the preview found sampled documents the server refuses the change for, the first
  click (or Enter) does not run: the footer explains that the run will fail on those
  documents (one operation: it stops there; batched: their batches fail, the others run)
  and that what already changed stays changed, and the button becomes **Run anyway**; a
  second click runs. Any new preview (filter, change, sample) asks again.
- While it runs: *Saving the backup… N documents* then *Applying the change…*; batched runs
  show a progress bar (*3,000 of 15,000 documents*), and **Stop** stops between batches.
- At the end the preview column shows the result: *15 documents matched, 14 modified* (or
  *15 deleted*), the batches that failed with the server's messages, *Stopped after N
  documents* when stopped, and the backup file (desktop: its path; server: downloaded). The
  footer shows **Close**; the tab's results reload.
- The run is recorded in the query history (type *Bulk change*), success or error, with the
  mongosh code, the duration and the number of documents changed or deleted.
- Closing the editor while something runs stops it.
- Ctrl+Enter, paste and drops inside the editor stay in it.

### Keyboard

Every control is reachable with Tab; the field combo box opens with ↓ or Alt+↓, moves with
↑ / ↓, accepts with Enter, closes with Esc. Ctrl+Enter refreshes the preview. Alt+← / Alt+→
in the preview column move between the samples.

## Behaviour details

- **Compilation.** Rows using only plain operators compile to an update document; when any
  row uses a template or an expression, the whole change compiles to an update pipeline:
  one `$set` stage with every value (plain operators translated with the same expressions
  as the preview: `$inc` → `$add` with `$ifNull`, literal values in `$literal`, …), then one
  `$unset` stage. Every row therefore sees the document as it was before the change, as
  with an update document. `$$REMOVE` removes a field (conversion fallbacks, conditions).
- The update (builder or code) must be either a non-empty document whose top-level keys are
  all operators (`$…`; a replacement document is refused) or a non-empty array whose stages
  are each one of `$set`, `$addFields`, `$project`, `$unset`, `$replaceRoot`,
  `$replaceWith`. Anything else is refused before reaching the server.
- `updateMany` never upserts; `$setOnInsert` has no effect.
- **Preview approach.** The samples are read with `find` (`_id` order) or `$sample`, every
  BSON type kept. The "after" of each sample is one aggregation
  `[{ $match: { _id } }, { $limit: 1 }, …stages]`, where the stages are the update pipeline
  itself or the update operators translated into `$set` / `$unset` stages (`$set`, `$unset`,
  `$inc`, `$mul`, `$min`, `$max`, `$rename`, `$currentDate` with a date, `$push` with
  `$each` / `$position` ≥ 0 / `$slice`, `$addToSet` with `$each`, `$pop`, plain `$pull`,
  `$pullAll`). The server evaluates every expression itself, so types follow its rules
  (Int32 × Int32 stays Int32). One aggregation per sample lets a failing document report its
  own error without hiding the others. Nothing is ever written: no transaction, no `$out` /
  `$merge` (the pipeline stages are checked first).
- **Preview limits** (Code mode): positional paths, numeric path components, `$bit`,
  `$currentDate` with `timestamp`, `$push` with `$sort` or a negative `$position`, `$pull` with
  conditions are not previewed (the note names them). A dotted path through an array applies
  to every element in an aggregation, where the server's update would fail.
- **Live count**: `countDocuments` with the tab's time limit, cancelled when the filter
  changes again.
- **Batched run**: one cursor reads the matching `_id`s in `_id` order (projection `_id`
  only); every *batch size* ids the change is applied with
  `{ $and: [filter, { _id: { $in: ids } }] }` (a document changed by another client so that
  it no longer matches is skipped). One cursor rather than `_id` ranges: range comparisons
  are bracketed by BSON type, so collections with mixed `_id` types would be skipped in
  part. The renderer polls the progress every 500 ms (`bulk:progress`). A batch refused by
  the server (validation rules, duplicate keys, type errors) is counted and reported (at
  most 20 messages kept) and the run goes on with the next batch. **Stop** ends the run
  between batches: the counts so far are shown (*Stopped*), the documents of the batches
  already applied stay changed.
- **Single run** Stop: the call ends at once with *Stopped* and the server operation is
  killed (`killOp`, found by its `mongrove:<nonce>` comment, a random nonce generated for
  the operation); documents already changed stay changed.
- **Server mode:** a batched change re-checks the user's write access before each batch and
  stops (with the counts so far) once it is revoked; revoking access or disconnecting also
  cancels a running change.
- **Backup**: one `find(filter)` streamed into the file; desktop: only a path chosen in the
  save dialog can be written (the dialog grants it); server mode: a per-user download in the
  transfers folder (one-hour lifetime, as exports). A failed or stopped backup deletes the
  partial file and the change does not run. The documents matching when the change runs
  may differ from those saved if other clients write in between.
- Preview reads and counts use the tab's timeout when set; the change itself has no time
  limit.
- Errors: parse errors as in the Query field; server errors with the server message;
  documents refused by validation rules or duplicate keys with the document-editing
  messages.

## Translations

Namespace `bulk` (`src/shared/locales/{en,it}/bulk.json`): entry points, editor sections,
operation and template names, comparison and unit names, preview texts, results (ICU
plurals), builder errors `bulk:builder.errors.*`, *not representable* reasons and the error
codes `bulk:errors.*`. MongoDB operators, stage names, `updateMany`, BSON type names and
field paths are not translated (they are syntax). Palette commands in `bulk` (`palette.*`),
toolbar buttons in `bulk` (`toolbar.*`), menu items in `bulk` (`menu.*`).

## Safety

- Changes data: only after the explicit **Update N documents** / **Delete N documents**
  button, which requires a fresh preview, and the typed collection name on connections with
  *Typed confirmation* on. The typed name is checked again in main (`confirmName`); a
  missing or wrong name is refused with `bulk:errors.confirmationRequired`.
- Blocked while the tab is read-only; in server mode every `bulk:*` channel except
  `bulk:cancel` and `bulk:progress` needs **write** access to the connection (channel
  policy); `bulk:cancel` and `bulk:progress` only reach the user's own operations (one
  service per user).
- The empty-filter warning makes "every document" visible before confirming; the backup
  makes the change reversible by hand (import the file with *Replace*).
- Expressions and values are parsed with `ejson-shell-parser`, never evaluated.
- Load: the live count is one `countDocuments` per pause in typing; the preview one count,
  one `find` (or `$sample`) of 5 and at most 5 aggregations by `_id`; a batched run reads
  the `_id`s once and sends one write per batch.

## Data and compatibility

- Filter and update travel as shell text and are parsed in main with the shared parser;
  documents come back as canonical EJSON.
- No new settings. Update pipelines need MongoDB 4.2+; `$replaceAll` 4.4+; `$dateAdd`,
  `$dateSubtract`, `$dateTrunc` 5.0+ (on older servers the preview shows the server's error).
- The backup file is a JSON array of canonical EJSON documents: Import (features/
  import-export.md, JSON) reads it back.

## Implementation notes

- Shared: `src/shared/types/bulk.ts` (requests, batch, progress, backup, codes),
  `src/shared/bulk/parse-update.ts` (update and single-value parser),
  `src/shared/bulk/builder.ts` (row model, templates, compilation, Code → rows,
  mongosh code), `src/shared/bulk/operator-stages.ts` (operators → `$set` / `$unset` stages,
  used by the preview and by the builder's pipelines).
- Main: `src/main/services/bulk/bulk-service.ts` (count, preview with sample order and
  per-sample errors, single and batched update/delete with progress, backup, cancel with
  `killOp`), `src/main/services/bulk/backup-target.ts` (desktop destination: granted path),
  `src/main/ipc/bulk.ts` (validation; channels `bulk:preview`, `bulk:update`,
  `bulk:delete`, `bulk:cancel`, `bulk:count`, `bulk:progress`, `bulk:backup`).
- Server mode: one `BulkService` per user in `register-server-ipc.ts` with a download
  destination (`src/server/ipc/bulk-backup-target.ts`, `TransferStore`); policies in
  `channel-policy.ts`.
- Renderer: `src/renderer/src/features/bulk/`: `bulk-store.ts` (open requests from the
  toolbar, menus, tree and palette), `useBulkChanges.tsx` (per tab), `BulkEditorDialog.tsx`
  and its parts (`FilterSection`, `ChangesSection`, `ChangeRowCard`, `TemplateEditor`,
  `ValueInput`, `FieldPicker`, `CodePanel`, `RunSection`, `PreviewPane`, `DiffView`,
  `RunResult`), `BulkTreeMenuItems.tsx` (side tree), the toolbar buttons in
  `documents/DocumentToolbar.tsx` and the context menu items in `results/CopyContextMenu.tsx`,
  `editor-reducer.ts` (pure editor state), `preview-model.ts` (diff, warnings, summary),
  `use-bulk-run.ts` (backup, single and batched run, progress polling, history).

## Tests

- `builder.test.ts`: compilation of every operation and template (table-driven), problems,
  conflicts, Code → rows round trips and the not-representable reasons.
- `builder-templates.test.ts` (mongodb-memory-server): every template compiled and run, the
  preview equals what the server writes (types included); per-document conversion errors.
- `bulk-service.test.ts` (mongodb-memory-server): count, sample order, nothing written by
  the preview, every supported operator, batched runs (equal to a single run, mixed `_id`
  types, failing batches, Stop, progress), backup content and destinations, typed
  confirmation, cancellation.
- `bulk-backup-target.test.ts` (server download), `bulk.test.ts` (IPC validation),
  `channel-policy.test.ts` (write access, user-only progress and cancel).
- Renderer: `editor-reducer.test.ts`, `preview-model.test.ts`, `bulk-store.test.ts`,
  `bulk-model.test.ts` (confirm conditions).

## Alternatives considered

- **A dedicated tab** instead of a full-height dialog: a bulk change is a short task that
  ends with a destructive confirmation and belongs to the collection tab it was opened from
  (its query, selection, lock and reload). A modal keeps the results in view behind it,
  cannot be left half-done in a forgotten tab or restored by the session, and matches the
  document editor and paste dialogs; the `workspace` size gives it the room of a tab.
- **Dry run in a transaction that is aborted**: exact for every operator, but it still
  writes (locks, conflicts), needs a replica set and does not work on standalone servers.
- **Applying the update in JavaScript in main**: re-implements MongoDB's update semantics;
  aggregation stages let the server compute the values with its own rules.
- **`_id` ranges for batches**: cheaper to describe but wrong on mixed `_id` types (see
  above).
- **Progress events** for batched runs: polling `bulk:progress` needs no new event channel
  and works the same over IPC and over the server-mode WebSocket.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — redesign: full-height editor with a change builder (typed values, templates
  computing values from each document's fields, free expressions; compiles to an update
  document or pipeline), Code mode with round trip, live match count, per-document diff
  preview with type changes and per-document server errors, random samples, optional
  backup file and batched run with progress and Stop, history recording; reachable from the
  result toolbar, the results' context menu (selected documents), the tree and the command
  palette (@manuxio)
- 2026-12-17 — the Query panel (filter + update) is open by default, sits between the changes
  and the run options, and is shown in the delete editor too (@manuxio)
- 2026-12-17 — Run anyway: confirming a change the preview shows the server refusing for some
  sampled documents asks for a second, explicit confirmation (@manuxio)
- 2026-12-17 — refused writes show the unique index and duplicated value, or the failed validation rules (features/error-states.md, *Write errors*) (@manuxio)
- 2026-12-17 — closing the editor with typed input asks *Discard changes?* (Escape no longer loses the filter) (@manuxio)
- 2026-12-17 — the server operation's comment is a random nonce (not the operation id);
  server mode: batched changes re-check write access between batches, and revocation
  cancels running changes (@manuxio)
