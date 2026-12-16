---
title: Bulk changes with preview and typed confirmation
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

# Bulk changes with preview and typed confirmation

## Summary

Update or delete every document that matches a filter (`updateMany` / `deleteMany`) from a
collection query tab. Before confirming, the user sees how many documents match and a
before/after preview of the first few, computed without writing anything (PROJECT.md §13,
§17).

## Problem

Changing many documents today means writing an `updateMany` in the shell without seeing what
it will touch: a wrong filter (or an empty one) silently changes the whole collection.

## User experience

- The **Run** button of the query toolbar has a drop-down menu. After *Run count* it lists
  **Update documents…** and **Delete documents…**. While the tab is read-only (its own lock,
  or read-only access in server mode) both items are disabled, with the tooltip *The tab is
  read-only: unlock it to change documents*. With pending inline edits, opening the dialog
  first asks to commit or discard them (the tab reloads after the change).
- The dialog (title *Update documents* / *Delete documents*, `database.collection` next to
  it) has:
  - **Filter**: starts from the tab's Query text; editable; shell syntax, validated as you
    type (same errors as the Query field). Skip, limit, sort and projection of the tab are
    not used.
  - **Update** (update only): an update document with operators
    (`{ $set: { status: "done" }, $inc: { n: 1 } }`) or an update pipeline
    (`[{ $set: { total: { $add: ["$a", "$b"] } } }]`), shell syntax, validated as you type.
  - **Preview** (*Preview again* after the first one): counts the matching documents and
    shows the first 5. For updates, two trees side by side: *Before* and *After*. For
    deletes, the documents that will be deleted. The delete dialog previews at once; the
    update dialog when the user asks.
  - With an empty filter (`{}`), a warning in bold: *The filter is empty: the change applies
    to all documents in the collection.*
  - When the "after" side cannot be computed (see Behaviour details) a note says why; the
    count and the "before" documents are still shown and the change can still run.
  - **Typed confirmation**: on connections with *Typed confirmation* on, a field *Type
    `<collection>` to confirm*.
  - Footer: a hint on the left saying what is still missing (*Preview the change before
    confirming*, *The filter or the update changed: preview again before confirming*,
    *No document matches…*, *The tab is read-only…*), **Cancel**, and the danger button
    **Update N documents** / **Delete N documents** (N from the preview).
  - While the preview or the change runs: a spinner line and a **Stop** button.
  - After the change: *3 documents matched, 2 modified.* or *3 documents deleted.*, and the
    footer shows only **Close**. The tab's results reload (page and total count).
  - Closing the dialog while something runs stops it.
- Ctrl+Enter, paste and drops inside the dialog stay in the dialog (they do not run the
  tab's query or paste documents into the collection).

## Behaviour details

- The confirm button is enabled only when: the tab is not read-only; nothing is running;
  a preview exists **for the current texts** (editing the filter or the update makes it
  stale); the preview matched at least one document; the typed name equals the collection
  name (when required).
- The count is the one of the preview; the server applies the change to the documents that
  match when it runs (the dialog says so).
- The update must be either a non-empty document whose top-level keys are all operators
  (`$…`; a replacement document is refused) or a non-empty array whose stages are each one
  of `$set`, `$addFields`, `$project`, `$unset`, `$replaceRoot`, `$replaceWith` (the stages
  `updateMany` accepts). Anything else is refused before reaching the server, with a
  translated error.
- `updateMany` never upserts; `$setOnInsert` therefore has no effect (also in the preview).
- **Preview approach.** The "before" documents are the first N matching the filter (natural
  order, every BSON type kept). The "after" documents are computed by one aggregation per
  sample: `[{ $match: { _id } }, { $limit: 1 }, …stages]`, where the stages are:
  - the update pipeline itself; or
  - the update operators translated into `$set` / `$unset` stages, values wrapped in
    `$literal`: `$set`, `$unset`, `$inc`, `$mul` (a missing field starts at 0), `$min`,
    `$max` (missing field → the value), `$rename`, `$currentDate` (`true` or
    `{ $type: "date" }` → `$$NOW`), `$push` (plain value, or `$each` with `$position` ≥ 0 and
    `$slice`), `$addToSet` (with `$each`), `$pop`, `$pull` (plain values), `$pullAll`.
  Nothing is ever written: no transaction, no `$out` / `$merge` (the pipeline stages are
  checked first).
- **Preview limits.** Not previewed (the note names the operator or path): positional paths
  (`tags.$`, `tags.$[]`, `tags.$[x]`), numeric path components (`items.0.qty`), `$bit`,
  `$currentDate` with `timestamp`, `$push` with `$sort` or a negative `$position`, `$pull`
  with conditions, documents or regexes. Approximations: a dotted path through an array
  applies to every element in an aggregation, where the server's update would fail; an
  update that the server would refuse (e.g. `$inc` on a string) shows the error at preview
  time or shows an "after" the server will not produce.
- Preview reads use the tab's timeout when set; the change itself has no time limit.
- **Stop**: the call ends at once with *Stopped* and the server operation is killed
  (`killOp`, found by its `mongrove:<operationId>` comment). Documents already changed by
  the server stay changed (the dialog says so) and the tab reloads.
- Errors: parse errors as in the Query field; server errors with the server message;
  documents refused by validation rules or duplicate keys with the document-editing
  messages.

## Translations

Namespace `bulk` (`src/shared/locales/{en,it}/bulk.json`): menu items, dialog texts,
results (ICU plurals for counts), preview notes and the error codes
`bulk:errors.*`. MongoDB operators, stage names, `updateMany` and field paths are not
translated (they are syntax).

## Safety

- Changes data: only after the explicit **Update N documents** / **Delete N documents**
  button, which requires a fresh preview, and the typed collection name on connections with
  *Typed confirmation* on. The typed name is checked again in main (`confirmName`); a
  missing or wrong name is refused with `bulk:errors.confirmationRequired`.
- Blocked while the tab is read-only; in server mode every `bulk:*` channel except
  `bulk:cancel` needs **write** access to the connection (channel policy). `bulk:cancel`
  only reaches the user's own operations (one service per user).
- The empty-filter warning makes "every document" visible before confirming.
- Load: the preview runs one `countDocuments`, one `find` with `limit 5` and at most 5
  aggregations by `_id`. The change itself is one `updateMany` / `deleteMany`.

## Data and compatibility

- Filter and update travel as shell text and are parsed in main with the shared parser
  (`ejson-shell-parser`, never evaluated); documents come back as canonical EJSON, so the
  preview shows the exact BSON types (`Int32` + `1` stays `Int32`, `NumberLong` stays
  Int64).
- No new settings or files. Update pipelines need MongoDB 4.2+.

## Implementation notes

- Shared: `src/shared/types/bulk.ts` (requests, codes, allowed stages),
  `src/shared/bulk/parse-update.ts` (Update field parser: wraps the text as `{u: …}` for the
  shell parser, maps error positions back).
- Main: `src/main/services/bulk/bulk-service.ts` (preview, update, delete, cancel with
  `killOp`), `src/main/services/bulk/preview-pipeline.ts` (operators → stages),
  `src/main/ipc/bulk.ts` (validation, channels `bulk:preview`, `bulk:update`,
  `bulk:delete`, `bulk:cancel`).
- Server mode: one `BulkService` per user in `register-server-ipc.ts`; policies in
  `channel-policy.ts`.
- Renderer: `src/renderer/src/features/bulk/` (`useBulkChanges` adds the Run-menu items and
  the dialog to `QueryTabView`; `BulkChangeDialog`; `bulk-model.ts` for validation and the
  confirm conditions).

## Tests

- `bulk-service.test.ts` (mongodb-memory-server): count and samples; nothing written by the
  preview; empty filter flag; pipeline and delete previews; unsupported cases with their
  issue; invalid filters/updates (including `$out` / `$merge` stages, never executed); for
  every supported operator, the preview equals the document really updated; update and
  delete counts; typed confirmation; server errors; cancellation; duplicate operation ids.
- `parse-update.test.ts`, `bulk.test.ts` (IPC validation), `bulk-model.test.ts` (confirm
  conditions), `channel-policy.test.ts` (write access).

## Alternatives considered

- **Dry run in a transaction that is aborted**: exact for every operator, but it still
  writes inside the transaction (write locks and conflicts with other writers), needs a
  replica set or sharded cluster and does not work on standalone servers. Rejected: the preview must never write.
- **Applying the update in JavaScript in main**: re-implements MongoDB's update semantics
  and type promotion; aggregation stages let the server compute the values with its own
  rules.

## Changelog

- 2026-12-16 — first version (@manuxio)
