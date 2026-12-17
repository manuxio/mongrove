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

### Builds in progress
When the server is building indexes on the collection, a *Builds in progress* panel sits
above the table, with one line per build (one `createIndexes` command, which can build
several indexes together): a spinner, *Index `name`* (or *Indexes `a_1, b_1`*), the keys,
and, when the server reports them, *62% of the documents scanned · running for 14 seconds*.
The panel and the *building* badges come from `$currentOp`; while a build is listed the tab
reloads the list quietly every 2 seconds, and when the last build ends the tree's
*Indexes (N)* node is reloaded too. Without the privilege to see other users' operations
the panel shows only the user's own builds; without `$currentOp` at all it is not shown.

While the tab is unlocked each build has **Cancel build…** (red ghost button). It asks
*Stop building `name` on `database.collection`? The index is not created and the work done
so far is discarded. If the build ends first, nothing is changed.* with the keys; on
connections with *Typed confirmation* the collection name must be typed. Confirming stops
the build with `killOp` and reloads the list.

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
- **More options**:
  - **Collation**: optional document (`{ locale: "en", strength: 2 }`), for every index
    kind; queries use the index only with the same collation.
  - For text keys: **Weights** (`{ title: 10 }`, whole numbers 1–99,999; fields not listed
    count 1) and **Default language** (`italian`, `none`…; empty = english).
  - For wildcard keys (`$**`): **Wildcard projection** (`{ secret: 0 }` or
    `{ "attrs.size": 1 }`).
  - With other keys the section shows a hint that text and wildcard indexes have more
    options. Values typed for a kind the keys no longer have are kept in the form but not
    sent.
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
  refuses it). A collation needs a `locale`; weights must be whole numbers 1–99,999; the
  default language is at most 64 characters; weights and a projection must not be empty
  documents. The server checks the rest (unknown languages, invalid collations, projections
  mixing inclusion and exclusion) and its message is shown in the dialog. An empty key field is only reported after *Create index* was pressed.
- Usage counts and dates come from every member / shard that answers `$indexStats`: the
  operations are summed and *since* is the earliest date. Sizes from `$collStats` are summed
  over shards.
- Without the privileges for `$indexStats` or `$collStats` the list is still shown; usage or
  size show *—* with a tooltip explaining why.
- The `_id_` index has no Hide / Drop; main refuses both anyway.
- Dropping an index that no longer exists: older servers report *The index no longer
  exists*; newer ones succeed silently. Either way the list is reloaded.
- Cancelling a build: main lists the `createIndexes` operations on the namespace with
  `$currentOp` and kills the one building exactly the chosen set of index names (the
  server's build coordinator when it is listed, otherwise the client's command). Killing an
  operation that has just finished does nothing, so a build that completed meanwhile is
  never dropped; when no matching operation is left main answers *No build in progress for these indexes: it has already ended.*
  and the list is reloaded. `dropIndexes` was not used because it would drop the
  index if the build ended between the click and the command.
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

- Create, drop, hide / unhide and cancelling a build are write actions: hidden or disabled while the tab is
  locked (the connection's *Open read-only* default locks a new tab; unlocking a production
  connection asks for confirmation, as for a query tab).
- Read-only access (server mode) keeps the tab locked; the server also refuses the write
  channels (`indexes:create`, `indexes:drop`, `indexes:setHidden`, `indexes:cancelBuild` need
  connection write access; `indexes:list` needs read access).
- Cancelling a build always asks for confirmation; with *Typed confirmation* main checks the
  collection name again. Builds of the `_id_` index are never cancelled.
- Drop always asks for confirmation; with *Typed confirmation* the collection name must be
  typed, and main checks it again (`confirmName`).
- Load: listing runs `listIndexes`, `$indexStats`, `$collStats` and `$currentOp` filtered
  on the namespace (metadata only, no collection scan). Building an index can load the server; the user sees the command before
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
  `setHidden`, `cancelBuild`), Electron-free, used by the desktop app and server mode.
- `src/main/ipc/indexes.ts`: request validation and registration of the channels
  `indexes:list`, `indexes:create`, `indexes:drop`, `indexes:setHidden`,
  `indexes:cancelBuild`; channel policies in
  `src/server/policy/channel-policy.ts`.
- Renderer: `features/indexes/` (tab view, table, builds panel `IndexBuilds.tsx`, dialogs,
  form model `index-form.ts`); new
  tab kind `indexes` (`features/tabs/types.ts`, snapshot parsing, `openIndexesTab` in the
  tabs store); tree context menu and double-click; *Indexes* button in the query toolbar.
- No new dependency.

## Tests

- `index-service.test.ts` (mongodb-memory-server): list with options, spec types, size and
  usage; views and missing collections; create with every option, TTL, duplicate-key and
  conflict errors, invalid payloads; drop with and without typed confirmation; `_id_`
  refused; hide / unhide; collation, text weights and language, wildcard projection; builds
  in progress (held with the `hangAfterStartingIndexBuild` fail point): listed with their
  keys, cancelled with `killOp`, a finished index not touched, `_id_` and typed confirmation
  refused.
- `ipc/indexes.test.ts`: request validation and channel registration.
- `index-form.test.ts`: form validation (including the more options), text / wildcard key
  detection, EJSON request, shell preview.
- `snapshot.test.ts`: the `indexes` tab kind round-trips; `channel-policy.test.ts`: read /
  write policies.

## Alternatives considered

- Typing the index name to confirm a drop: PROJECT.md §13 asks for the collection or
  database name, so the collection name is used, as for deleting documents.
- Managing indexes from a dialog instead of a tab: a tab keeps the list visible next to the
  query tabs and survives session restore.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — the *Create index* dialog can start with suggested keys (features/index-suggestions.md) (@manuxio)
- 2026-12-17 — builds in progress are shown and can be cancelled; the create form has collation, text weights and default language, and wildcard projection (@manuxio)
