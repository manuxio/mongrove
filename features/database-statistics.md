---
title: Database and collection statistics
slug: database-statistics
status: implemented
area: explorer
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Database and collection statistics

## Summary

A read-only **Statistics** tab for a database or a collection: sizes, document counts,
index sizes, compression, capped and validation settings, plus a chart of the largest
collections. Data is read when the tab opens and on Refresh, never in the background.

## Problem

Knowing which collections take the most space, how large the indexes are or whether a
collection is capped or validated means typing `db.stats()`, `$collStats` and
`listCollections` in the shell and reading raw numbers in bytes.

## User experience

- **Where it appears**: *Statistics* in the context menu of database and collection nodes
  of the tree; *Database statistics* and *Collection statistics* in the command palette
  (Ctrl+K) for the active connection, database or collection. The collection view is also
  reachable by clicking a collection name in the database view.
- **Database view** (`<database> · statistics` tab):
  - cards: data size, storage size (with total on disk including indexes), index size,
    documents, average document size, collections, views, indexes;
  - *Largest collections*: horizontal stacked bar chart (storage and indexes) of the 15
    largest collections;
  - *Collections* table, sortable on every column (keyboard and `aria-sort`): name (with
    *view* / *time series* badges), estimated documents, data size, storage, index count,
    index size, average document size. Views show no numbers.
- **Collection view** (`<collection> · statistics` tab):
  - toolbar: Refresh, *Indexes* (opens the Indexes tab), *Schema* (opens the Schema tab);
  - cards: estimated documents, data size, storage size (with free space when known),
    index size and count, average document size, compression ratio and compressor
    (WiredTiger block compressor);
  - *Capped collection*: maximum size, maximum documents and share of the size used;
  - *Time series*: time field, meta field, granularity;
  - *Index sizes*: name, keys, size and share of the total index size;
  - *Validation rules*: validator as read-only code, validation level and action;
  - views show their source collection and pipeline only.
- **Refresh** button and F5 reload the data; the time of the last read is shown on the
  right of the toolbar. There is no auto-refresh.
- **States**: a waiting state with a spinner on first read; while refreshing the old numbers stay
  visible. Connection lost and insufficient privileges use the shared error states
  (`features/error-states.md`). When only part of the data is refused (for example
  `dbStats` but not `listCollections`), the readable sections are shown and each refused
  section shows its own short error.

## Behaviour details

- Database view: `dbStats` and `listCollections` (`nameOnly`, `authorizedCollections`) run
  in parallel; then one `$collStats: { storageStats: {} }` per collection, at most 6 at a
  time, views skipped. At most 500 collections are read (`MAX_STATS_COLLECTIONS`); the
  table says when the list is truncated.
- Collection view: `listCollections` filtered by name (type and options), then
  `$collStats` storage stats and `listIndexes` in parallel. Views stop after
  `listCollections`.
- Every command carries `maxTimeMS` 10,000 and the `mongrove:<id>` comment.
- The request fails as a whole only when every part fails; otherwise failures are reported
  per section (`summaryError`, `collectionsError`, `storageError`, `indexesError`,
  `optionsError`) or per row. A lost connection always fails the whole request.
- Compression ratio = `size / (storageSize - freeStorageSize)`; the compressor is read from
  the WiredTiger `creationString` (`block_compressor=`). Engines without WiredTiger data
  show no compression card. Ratios below 1 (tiny collections) keep two significant digits.
- Sharded collections: `$collStats` returns one entry per shard; numbers are summed and the
  shard count is reported.
- The tab is restored with the session; the data is read again only when it is shown.

## Translations

Namespace `insights` (`database.*`, `collection.*`, `common.*`, `menu.*`, `palette.*`).
MongoDB names (validator operators, compressor names, validation level/action values,
collection names) stay untranslated. Sizes and numbers use `Intl` through the shared
formatters.

## Safety

- Read-only: no command changes data.
- Server load: only metadata commands, never a collection scan; nothing runs until the
  user opens the tab or presses Refresh; per-collection reads are limited to 6 in
  parallel and 500 collections.
- Server mode: `stats:database` and `stats:collection` need *read* permission on the
  connection.

## Data and compatibility

- Index keys and validator documents travel as canonical EJSON.
- No new settings or files.
- `$collStats` needs MongoDB 3.4+; time series details need 5.0+.

## Implementation notes

- Main: `src/main/services/stats/stats-service.ts` (`StatsService`), IPC
  `src/main/ipc/stats.ts`, channels `IPC.stats.database` / `IPC.stats.collection`, types in
  `src/shared/types/stats.ts`; registered in server mode with the *read* policy.
- Renderer: `src/renderer/src/features/insights/stats/` (store per tab, cards, table,
  details) and `insights/chart/` (lazy ECharts chunk shared with the Schema tab).
- Tab kinds `databaseStats` and `collectionStats` (stateless, restored with the session).
- No new dependency.

## Tests

- `stats-service.test.ts` (mongodb-memory-server): database and collection summaries,
  views, capped, validator, time series, missing collection, a user with only
  `find`/`listCollections`/`listIndexes` (partial results), a user with no rights (whole
  refusal), helpers (compressor, sums, ratio).
- `src/main/ipc/stats.test.ts`: request validation.
- `collections-sort.test.ts`: table sorting; channel policy tests for server mode.

## Alternatives considered

- Auto-refresh like the server status tab: rejected, statistics change slowly and
  `$collStats` on many collections is not free.
- `collStats` command: deprecated; `$collStats` works on recent servers and on sharded
  collections.

## Changelog

- 2026-12-17 — first version (@manuxio)
