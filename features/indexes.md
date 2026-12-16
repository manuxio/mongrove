---
title: Indexes
slug: indexes
status: implemented
area: explorer
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Indexes

## Summary

An *Indexes* tab per collection lists its indexes with keys, options, size and usage, and
lets the user create an index (with a preview of the `createIndex` command), drop one (with
confirmation) and hide / unhide one (PROJECT.md §14).

## Problem

The tree shows the indexes of a collection, but not whether they are used or how big they
are, and changing them means typing `createIndex` / `dropIndex` / `collMod` commands in
another tool.

## User experience

### Opening
- Tree: double-click the *Indexes (N)* node of a collection, or one of its indexes; or
  right-click a collection (not a view), the *Indexes* node or an index › *Manage indexes*.
  The expander (+ / −) of the *Indexes* node still only expands it.
- Query tab: the *Indexes* button in the query toolbar, after Run.
- One Indexes tab per collection: opening it again activates the tab already open. The tab
  title is `collection · indexes`; the breadcrumb, environment label, warning bar and tab
  colour are the same as for a query tab.
- The tab is restored with the session and can be dragged to another window like a query
  tab.

### Toolbar
- **Create index…** (primary) opens the create dialog. Disabled while the tab is locked,
  with the tooltip *The tab is read-only: unlock it to create indexes*.
- **Refresh** reloads the list (also F5 while the focus is in the tab).
- On the right: the number of indexes and the lock toggle (*Read-only* / *Editing*), the
  same toggle as the Result toolbar of a query tab.

### List
A table with one row per index, in the server's order:
- **Name**.
- **Keys** in shell syntax (`{ status: 1, date: -1 }`); for a partial index the filter
  under it (`partial: { total: { $gt: 10 } }`).
- **Options**: badges *unique*, *sparse*, *TTL 3600s*, *partial* (tooltip: the filter),
  *hidden* (warning tone), *building* while the server is still building it.
- **Size**: from `$collStats` storage statistics, with decimal units.
- **Usage**: `$indexStats` operations (*12 operations*) and *since* the date the counter
  started (server start or index creation).
- **Actions** (only while the tab is unlocked, never for `_id_`): **Hide** / **Unhide**
  and **Drop…** (red ghost button).

States: *Loading indexes…* (the previous list stays while refreshing), an error state with
the server message and *Retry*, and *No indexes* for views and collections that do not
exist yet.

### Create index dialog
- **Keys** (required, shell syntax, monospaced): `{ field: 1 }`, `-1`, or an index type
  `"text"`, `"2dsphere"`, `"2d"`, `"hashed"`; wildcard `{ "$**": 1 }` is accepted.
- **Name** (optional; empty = server default name such as `status_1_date_-1`).
- Switches **Unique**, **Sparse**, **Hidden**.
- **Expire after (seconds)**: optional TTL.
- **Partial filter**: optional filter document in shell syntax.
- **Command**: live preview of the command that will run, e.g.
  `db.getSiblingDB("shop").getCollection("orders").createIndex({ status: 1 }, { unique: true })`.
- **Create index** runs it; while the server builds the index the footer shows *Building the
  index…*. *Cancel* closes the dialog; a build already sent continues on the server and the
  list is refreshed when it ends.
- Errors (conflicting index, duplicate keys for a unique index, server errors) are shown in
  the dialog with the server message; the dialog stays open.

### Drop index dialog
*Drop the index `name` from `database.collection`? Queries that use it will become slower.*
with the index keys. On connections with *Typed confirmation*, the collection name must be
typed (as for deleting documents).

After a create, drop, hide or unhide, the list and the tree's *Indexes (N)* node of the
collection are reloaded.

## Behaviour details

- Form validation (live): keys must be a non-empty document whose values are a non-zero
  number or one of the index type names; parse errors show their line and column, like the
  query fields. TTL is a whole number 0–2147483647 and needs exactly one key. A partial
  filter must not be empty. *Sparse* and a partial filter cannot be combined (the server
  refuses it). An empty key field is only reported after *Create index* was pressed.
- Usage counts and dates come from every member / shard that answers `$indexStats`: the
  operations are summed and *since* is the earliest date. Sizes from `$collStats` are summed
  over shards.
- Without the privileges for `$indexStats` or `$collStats` the list is still shown; usage or
  size show *—* with a tooltip explaining why.
- The `_id_` index has no Hide / Drop; main refuses both anyway.
- Dropping an index that no longer exists: older servers report *The index no longer
  exists*; newer ones succeed silently. Either way the list is reloaded.
- Hide / unhide uses `collMod` and needs MongoDB 4.4 or later; older servers return their
  own error, shown under the toolbar.

## Translations

Namespace `indexes` (`src/shared/locales/{en,it}/indexes.json`): tab title, toolbar, table
headers, badges, actions, states, the create and drop dialogs, form problems and the error
codes `indexes:errors.*`. The menu item *Manage indexes* and the query toolbar button also
come from this namespace. MongoDB names stay untranslated: index type names (`text`,
`2dsphere`…), `createIndex`, the shell syntax of keys and filters, and `sparse` / `TTL` in
badges.

## Safety

- Create, drop and hide / unhide are write actions: hidden or disabled while the tab is
  locked (the connection's *Open read-only* default locks a new tab; unlocking a production
  connection asks for confirmation, as for a query tab).
- Read-only access (server mode) keeps the tab locked; the server also refuses the write
  channels (`indexes:create`, `indexes:drop`, `indexes:setHidden` need connection write
  access; `indexes:list` needs read access).
- Drop always asks for confirmation; with *Typed confirmation* the collection name must be
  typed, and main checks it again (`confirmName`).
- Load: listing runs `listIndexes`, `$indexStats` and `$collStats` (metadata only, no
  collection scan). Building an index can load the server; the user sees the command before
  running it.

## Data and compatibility

- Keys, partial filters and the full index specification travel as canonical EJSON; user
  input is parsed with the shell parser (never evaluated). Index specifications are read
  with `promoteValues: false`, so an Int32 / Double key value keeps its type.
- No new settings or files.
- Hidden indexes need MongoDB 4.4+; everything else works on every supported version.

## Implementation notes

- `src/shared/types/indexes.ts`: request / response types, `INDEX_ERROR_CODES`.
- `src/main/services/indexes/index-service.ts`: `IndexService` (`list`, `create`, `drop`,
  `setHidden`), Electron-free, used by the desktop app and server mode.
- `src/main/ipc/indexes.ts`: request validation and registration of the channels
  `indexes:list`, `indexes:create`, `indexes:drop`, `indexes:setHidden`; channel policies in
  `src/server/policy/channel-policy.ts`.
- Renderer: `features/indexes/` (tab view, table, dialogs, form model `index-form.ts`); new
  tab kind `indexes` (`features/tabs/types.ts`, snapshot parsing, `openIndexesTab` in the
  tabs store); tree context menu and double-click; *Indexes* button in the query toolbar.
- No new dependency.

## Tests

- `index-service.test.ts` (mongodb-memory-server): list with options, spec types, size and
  usage; views and missing collections; create with every option, TTL, duplicate-key and
  conflict errors, invalid payloads; drop with and without typed confirmation; `_id_`
  refused; hide / unhide.
- `ipc/indexes.test.ts`: request validation and channel registration.
- `index-form.test.ts`: form validation, EJSON request, shell preview.
- `snapshot.test.ts`: the `indexes` tab kind round-trips; `channel-policy.test.ts`: read /
  write policies.

## Alternatives considered

- Typing the index name to confirm a drop: PROJECT.md §13 asks for the collection or
  database name, so the collection name is used, as for deleting documents.
- Managing indexes from a dialog instead of a tab: a tab keeps the list visible next to the
  query tabs and survives session restore.

## Open questions

- Cancelling an index build in progress (it would mean dropping the index while it is
  being built).
- More options in the create form (collation, text weights and language, wildcard
  projection).

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — the *Create index* dialog can start with suggested keys (features/index-suggestions.md) (@manuxio)
