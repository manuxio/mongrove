---
title: Auto-refresh of query, aggregation and chart results
slug: auto-refresh
status: accepted
area: results
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Auto-refresh of query, aggregation and chart results

## Summary

Run a tab's query or aggregation again every N seconds or minutes, to watch a collection
change: the Result view and the Chart view (features/query-charts.md) update in place.

## Problem

Watching a queue, the latest orders or an error log means pressing Run again and again.

## User experience

- In the result toolbar of query and aggregation tabs, an **Auto-refresh** button with a
  menu: *Off*, 5 s, 10 s, 30 s, 1 min, 5 min, 15 min, *Custom…* (seconds or minutes,
  5 seconds to 24 hours).
- While on, the button shows the interval and a small countdown ring; the tab title gets a
  refresh mark; **Pause** / **Resume** in the menu; clicking the button opens the menu.
- Each refresh runs the last-run query again (the shown one, not unsaved edits in the
  query fields), keeping the page, page size, view mode, expanded tree nodes and scroll
  position, and the selection when the selected documents are still there.
- The status bar of the result shows *Refreshed at 14:32:05* and, after an error, the
  error with *Retrying in 30 s*.
- In the Chart view the chart refreshes (its data read again) at the same interval.

## Behaviour details

- The next run starts N seconds after the previous one **finished** (no overlap).
- Paused automatically (and resumed when the condition ends):
  - while the tab is not the active tab or the window is hidden/minimised;
  - while a document is being edited, a dialog of the tab is open, or documents are
    selected for a bulk change;
  - while the query fields have unsaved edits that are being typed (resumes 2 s after the
    last keystroke; the refresh still runs the last-run query).
- Errors: after an error the interval doubles (up to 5 min); after 5 errors in a row
  auto-refresh stops with a message. A success restores the interval.
- Not available (button disabled, with the reason as tooltip) for aggregations with `$out`
  or `$merge` (they need a confirmation each time), for Explain, and while the tab is
  locked by a connection error.
- Count: the "Run count" result is not refreshed automatically (it can be expensive).
- The interval is part of the tab state, but auto-refresh always starts **off** when the
  app starts or a tab is restored (never runs queries on its own after a restart).
- Runs made by auto-refresh are **not** recorded in the query history (only the first,
  manual run is).
- Production connections: allowed (reads only); the minimum interval is 5 s everywhere.

## Translations

New keys in `results` (button, menu, custom dialog, status texts, reasons when disabled),
with Italian.

## Safety

- Read only; destructive pipelines are excluded.
- Load: minimum 5 s, no overlapping runs, backoff on errors, paused when not visible.

## Data and compatibility

- Tab state gains `autoRefresh: { intervalMs: number } | null` (persisted, started off).

## Implementation notes

- Renderer only: a `useAutoRefresh` hook (timer, pause conditions, backoff) used by the
  query and aggregation controllers; the run path gets a `silent` flag (keep view state,
  no history entry, no "running" placeholder replacing the results — a small spinner in
  the toolbar instead).
- The Chart view subscribes to the same tick.

## Tests

Unit tests for the scheduler (no overlap, backoff, stop after 5 errors, pause/resume
conditions, start off after restore) with fake timers; controller tests that a silent run
keeps page, view state and selection and does not add a history entry.

## Changelog

- 2026-12-17 — first version (@manuxio)
