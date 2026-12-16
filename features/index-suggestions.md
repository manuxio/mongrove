---
title: Index suggestions for collection scans
slug: index-suggestions
status: implemented
area: query
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Index suggestions for collection scans

## Summary

When a query does a COLLSCAN, Mongrove proposes an index built from the query's filter and
sort with the Equality → Sort → Range rule, and opens the usual *Create index* dialog with
the keys filled in (PROJECT.md §14, §12, §4).

## Problem

A COLLSCAN warning says what is wrong but not what to do. Choosing the order of the fields
of a compound index is easy to get wrong.

## User experience

- **Explain** of the query tab and of the aggregation editor: under the summary, when the
  winning plan has a COLLSCAN.
- **Server status › Current operations › Details** of an operation whose plan has a
  COLLSCAN.
- **Profiler › Slow queries › Details** of an entry whose plan has a COLLSCAN.

The panel shows `Suggested index: { status: 1, customerId: 1, createdAt: -1, total: 1 }`, the
fields by role (`Equality: … · Sort: … · Range: …`) and *Create index…*. The button opens the
*Create index* dialog of the Indexes feature with the keys filled in: the user can change
name, options and keys, sees the `createIndex` preview and confirms there. After creation:
"Index <name> created. Run the query again to use it." and the tree's *Indexes* node
reloads.

*Create index…* is disabled (tooltip) while the tab is locked or the user has read-only
access. When no index can be proposed, one line says why.

## Behaviour details

Rules (`src/shared/indexes/suggest.ts`):
1. Equality fields, in the order written: literal values, sub-documents, `$eq`, `$in`,
   `$all`, `$elemMatch`.
2. Sort fields with their directions, skipping those already used for equality; `$meta`
   sorts are ignored.
3. Range fields: `$gt`, `$gte`, `$lt`, `$lte`, `$ne`, `$nin`, `$exists`, `$regex` (and
   regular expression literals), `$type`, `$mod`, `$size`, `$not`, bit operators.
4. A field both equal and range counts as equality. `$and` is flattened; a `$or` with one
   branch is read as that branch.
5. At most 32 fields (MongoDB limit).

No suggestion (with the reason shown): no filter or sort field; a `$or` with several
branches (one index per branch is needed); `$text` or geo operators (special index types);
only `_id`; an existing index already starts with the proposed keys (same or all-reversed
directions: it may be hidden, or the planner chose a scan).

Query shapes: the query tab uses its Filter and Sort fields (parsed, never evaluated); the
aggregation editor its leading `$match` / `$sort` stages; operations and profile entries
their command (`find`, `aggregate`, `count`, `distinct`, `findAndModify`, `update`,
`delete`, `explain`), with the collection from the command or the namespace. System
collections get no suggestion.

## Translations

`indexes:suggest.*` (English and Italian). Field names and the key document are data, not
translated.

## Safety

Nothing is created without the *Create index* dialog and its confirmation button; building
an index on a large collection takes time and load, which the dialog's usual behaviour
covers. Server mode: creating needs write access (policy of `indexes:create`).

## Data and compatibility

Values are only inspected, never converted: BSON numbers (Int32, Long, Double, Decimal128)
are read for sort directions. No settings.

## Implementation notes

- Pure logic in `src/shared/indexes/suggest.ts`; renderer panel
  `src/renderer/src/features/indexes/IndexSuggestion.tsx`, shapes from query text in
  `suggestion-shapes.ts`; `CreateIndexDialog` accepts `initialValues`.

## Tests

Unit tests of the rule, operators, BSON numbers, `$or`, reasons, existing indexes, field
limit, pipeline and command shapes, namespaces, plan summaries.

## Alternatives considered

- Asking the server (`$indexStats`, query settings): not available on every version and
  not a recommendation. The ESR rule is MongoDB's own guidance and needs no round trip.

## Changelog

- 2026-12-16 — first version (@manuxio)
