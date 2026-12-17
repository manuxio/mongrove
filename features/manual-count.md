---
title: Document totals counted only on request
slug: manual-count
status: implemented
area: query
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Document totals counted only on request

## Summary

Mongrove never counts documents on its own. The total of a query and the size of the
active collection are counted only when the user clicks a *Count* button.

## Problem

Counting is a performance problem. A `countDocuments` on a broad filter scans an index or
the whole collection, and on a view even the "estimated" count runs the whole view. Until
now a count started after every find (unless a setting turned it off), after each Refresh
when a total was known, and in the status bar whenever the active tab changed or showed a
new result. On a large or busy server, that is a lot of load nobody asked for.

## User experience

- **Result counter** (query tabs): after a run it shows the range (*Documents 1 to 50*) and
  a **Count** button. Clicking it counts the documents matching the shown query, with a
  spinner and a Stop button while it runs. *Run count* in the Run menu works as before.
- **Status bar**: on the right, for a tab with a collection, a **Count documents** button.
  Clicking it shows *Counting {collection}…*, then *{collection}: N documents* (estimated from
  the collection's metadata, as before). Clicking that text counts again. On failure it
  shows *Count failed, try again*, which retries.
- **Settings**: the *Count all matching documents — In the background* switch is removed.

## Behaviour details

- No count runs on a find, a page change, a page size change, a Refresh, a write, an
  auto-refresh run, a tab switch or a restore.
- Free total: when the whole result fits in the first page (no next page), the total is
  known without asking the server and is shown as before. This costs nothing.
- Refresh (and the re-read after a write) forgets a known total unless the free rule
  applies, since documents may have been inserted or deleted. The counter offers *Count*
  again; it never shows a total that may be stale.
- Paging through a query keeps its known total (same query, nothing re-read).
- The status bar keeps the last count of each collection for the session: going back to a
  tab of that collection shows it again without asking the server. It is never refreshed
  on its own.
- Aggregation tabs already counted only on request; unchanged.
- The export wizard's progress estimate (features/import-export.md) is unchanged: it is
  read once when the wizard opens, for a single collection, from metadata.

## Translations

`layout:statusBar.countDocuments`, `countTooltip`, `counting`, `countAgainTooltip`,
`countFailed` (en and it). Removed: `layout:statusBar.estimatedTooltip`,
`settings:query.count.*`.

## Safety

Read-only. Fewer queries reach the server than before.

## Data and compatibility

The `query.countInBackground` setting is removed. Files that still have it load fine:
validation keeps only known keys, so the value is dropped on the next write.

## Implementation notes

- `features/query/actions.ts`: `runFind` no longer starts a count; the `countAfter` option
  becomes `forgetCount` (used by Refresh), which drops a known total.
- `app/layout/use-collection-count.ts` and `CollectionCountItem.tsx`: the status bar count
  runs only on click and keeps a per-collection result.
- `shared/types/settings.ts`, `settings-validation.ts`, `QueriesSection.tsx`: setting removed.

## Tests

- Settings sanitising drops an old `countInBackground` key.
- Query state: `forgetCount` resets the count.
- Driven in Electron: running a query, refreshing and switching tabs starts no count;
  *Count* and *Count documents* count on click.

## Changelog

- 2026-12-17 — first version, implemented (@manuxio)
