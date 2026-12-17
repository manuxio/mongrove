---
title: Schema analysis
slug: schema-analysis
status: implemented
area: explorer
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Schema analysis

## Summary

A **Schema** tab that analyses a random sample of a collection, optionally restricted by a
filter, and shows every field path with its presence, BSON types, value ranges, histograms,
most frequent values and distinct counts. It runs only when the user clicks Analyze.

## Problem

MongoDB collections have no fixed schema. Finding out which fields exist, how often, with
which types (a `total` that is sometimes a double and sometimes a Decimal128, a field that
is often `null`) means reading many documents by hand or writing aggregation pipelines.

## User experience

- **Where it appears**: *Analyze schema* in the context menu of collection nodes; *Analyze
  schema* in the command palette (Ctrl+K) for the active collection; *Schema* button in
  the query toolbar next to *Indexes* (it carries the current query filter); *Schema*
  button in the collection statistics tab. One Schema tab per collection: opening it again
  focuses the existing tab.
- **Toolbar**: sample size (default 1,000, from 1 to 100,000), optional filter in shell
  syntax (validated as you type), *Analyze* / *Analyze again*, *Stop* while running,
  *Export JSON*.
- **Idle state**: explains that nothing is read until Analyze is pressed; the analysis
  never starts on its own, also not when the tab is restored with the session.
- **Running**: progress bar "Sampling… n of m documents", updated about three times per
  second; *Stop* cancels the server operation.
- **Result**: summary line (documents sampled, time, field count) and two panes, side by
  side on wide windows and stacked on narrow ones:
  - **Field tree** (virtualised, `role="tree"`, arrow keys to move and expand/collapse):
    field paths with nested documents and arrays of documents as children; per row a
    presence bar with percentage and the BSON types with their share. Small results are
    fully expanded.
  - **Detail panel** for the selected field: *Copy path*, *Filter on this field* (opens a
    query tab on the collection with `{ <path>: { $exists: true } }`), presence, type
    shares, distinct values in the sample, then per type:
    - numbers and dates: minimum, maximum and a histogram (20 bins; per-value bars for
      small integer ranges);
    - ObjectIds: oldest and newest creation time, minimum and maximum, histogram of
      creation times;
    - strings: length range and the 10 most frequent values with counts and share;
    - booleans: true and false counts;
    - arrays: length range, average length, element types.
- **States**: empty collection or no match ("No documents sampled"), stopped, connection
  lost, insufficient privileges and other errors use the shared error states
  (`features/error-states.md`).
- **Export JSON** saves the whole analysis (request, sample size, every field with its
  statistics, values as canonical EJSON) as `<collection>-schema.json`.

## Behaviour details

- Pipeline: `[{ $match: filter }?, { $sample: { size } }]`, with `allowDiskUse`, batch size
  500, the `mongrove:<id>` comment, the read preference and timeout of the connection or
  of the query tab. Documents are streamed and analysed one at a time; memory does not
  grow with the sample size beyond the fixed caps below.
- Field paths: array elements are folded into the array's path (`items.sku`); at most
  2,000 paths and 12 levels of nesting are kept; the summary says when paths were dropped.
- Presence = documents that contain the path / documents sampled. Type shares are counted
  per value (array elements count one each).
- Distinct values: exact up to 1,024 distinct values per field, then a HyperLogLog
  estimate (2,048 registers, about 2% error), marked as *About … (estimate)*.
- Histograms use every value up to 10,000 per field, then a uniform reservoir of 10,000
  values scaled to the total; the panel says when the bars are approximate.
- Most frequent strings: at most 1,000 distinct strings per field and 200,000 in total are
  counted; past those limits counts are lower bounds and the panel says so. Long values are
  cut to 200 characters.
- Cancel: *Stop*, closing the tab, disconnecting or leaving the app end the server
  operation (`killOp` on the commented operation) and discard the partial result.
- The filter is parsed with the shared shell parser, never evaluated.

## Translations

Namespace `insights` (`schema.*`, `menu.*`, `palette.*`). BSON type names (`objectId`,
`double`, `decimal`, …), operators (`$sample`, `$exists`) and field values stay
untranslated. Percentages, numbers, dates and durations use `Intl`.

## Safety

- Read-only.
- Server load: nothing runs without a click; `$sample` on the whole collection uses the
  random cursor of the storage engine when the sample is under 5% of the collection,
  otherwise a sort over a collection scan; the sample size is capped at 100,000; a filter
  without an index scans the collection (the toolbar says so). The operation can be
  stopped at any time and is killed on the server.
- Server mode: `schema:analyze` needs *read* permission on the connection; progress and
  cancel are limited to the operations of the same user.

## Data and compatibility

- Minimum and maximum values and top values travel as canonical EJSON (Long, Decimal128,
  Date and ObjectId keep their type).
- No new settings or files.

## Implementation notes

- Main: `src/main/services/schema/schema-analyzer.ts` (per-field accumulators),
  `cardinality.ts` (53-bit hash, exact set then HyperLogLog),
  `schema-analysis-service.ts` (aggregation, progress, cancel); channels
  `schema:analyze`, `schema:analysisProgress`, `schema:cancelAnalysis` in
  `src/main/ipc/schema.ts`; types in `src/shared/types/schema-analysis.ts`. Progress is
  polled, like bulk changes.
- Renderer: `src/renderer/src/features/insights/schema/` (store, toolbar, field tree,
  detail panel), histograms through the lazy ECharts chunk in `insights/chart/`.
- Tab kind `schema`, restored with the session without its result (sample size and filter
  start again from the defaults).
- No new dependency.

## Tests

- `schema-analyzer.test.ts`: paths, nested documents, arrays of documents, types, ranges,
  histograms, reservoir, top values and caps, distinct counting (exact and estimate), path
  limits.
- `schema-analysis-service.test.ts` (mongodb-memory-server): sample and filter, presence,
  types and values, Decimal128 kept exact, progress, cancel with `killOp`, unknown and
  duplicate operation ids.
- `src/main/ipc/schema.test.ts`: request validation; `schema-model.test.ts`: field tree,
  sample-size parsing, `$exists` filter, export; channel policy tests for server mode.

## Alternatives considered

- Reading the first N documents instead of `$sample`: biased towards old documents.
- Running the analysis as an aggregation on the server (`$objectToArray` + `$group`):
  heavier on the server and unable to compute histograms and top values in one pass.

## Changelog

- 2026-12-17 — first version (@manuxio)
