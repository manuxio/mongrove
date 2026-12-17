---
title: Query history
slug: query-history
status: implemented
area: history
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Query history

## Summary

Every query run in a query tab (find, count, explain), successful or not, is recorded in a
history shared by all windows (per user in server mode) and kept between sessions. The
history is always within reach: a docked side panel (Ctrl+H), the History button of the
query tab, a clock menu and Alt+↑ / Alt+↓ in the Query field, the Collection history node
and "Show history" in the tree, and the start page of a connection.

## Problem

Queries typed during an investigation are lost as soon as the fields change. Finding "the
query I ran on production yesterday", re-running it on test or noting why it was slow means
retyping it from memory.

## User experience

- **Docked panel** (mockup `docs/mockups/11-query-history.png`): opened with **Ctrl+H**, the
  clock icon in the side bar header, the **History** button of the query tab toolbar, the
  **Collection history** node of a collection in the tree, or **Show history** in the context
  menu of a connection, a database or a collection. It sits at the right of the tab area and
  stays open while you work.
  - Opened from a tab, the toolbar or Ctrl+H, it **follows the active tab**; opened from the
    tree, it shows that node's history until **Follow the active tab** is clicked.
  - **Scope**: Collection · Database · Connection · All (only the scopes the context allows).
  - **Search** in the query texts, notes, error messages and names; every word must match.
  - **Filter chips** (mockup): All · N, one chip per type with its count (Find always shown),
    Saved, Errors, Slower than 1 s. **Selects**: date (any, today, last 7 / 30 days),
    environment, outcome (any, successful, errors).
  - Entries are **grouped by day** (Today, Yesterday, then the full date), newest first.
  - Each entry shows its type (or ERROR), time, the operation type for errors, duration,
    documents returned or counted ("50+ documents" when more pages exist), the query (filter,
    then projection / sort / skip / limit), the error message, "Saved as …" and its note.
    In scopes wider than a collection it also shows `database.collection`, the connection
    name and its environment label.
  - Actions: **Open** (in the active tab when it is on the same collection, otherwise in a new
    tab, and runs it), **Copy** (shell code `db.getSiblingDB(…).getCollection(…).find(…)`),
    **star** (save to saved queries, see `saved-queries.md`; a filled star removes the saved
    query after confirmation), and a **⋯ menu**: Open in current tab, Open in new tab, Open on
    another connection (submenu of the other open connections, e.g. re-run on test a query
    seen in production), Add / Edit note…, Delete entry.
  - Footer: the Ctrl+H hint, **Export** (JSON file), **Import** (JSON file, result shown in the
    panel), **Clear history…** (confirmation).
  - Empty states: "No queries yet" and "No matching queries".
- **Query field**: a **clock button** right of the Query field opens the latest 10 distinct
  queries run on this collection; picking one fills the fields (it does not run). **Alt+↑ /
  Alt+↓** in any query field step through the same list (older / newer); going past the newest
  restores what was typed before.
- **Start page**: with no tab open, the main area lists the latest queries run on the
  connection opened last, each with Open (connects if needed and opens a new tab), and
  "Show all" (panel scoped to that connection).
- **Settings › Queries and results › Query history**: entries kept (100, 500, 1,000 —
  default — 5,000, 10,000). Lowering it deletes the oldest entries at once. Below it, the
  switch **Record the automatic run when opening a collection** (off by default).
- **Command palette** (Ctrl+K): query history entries are one of its sources (`!` prefix);
  see `command-palette.md`.
- **SmartShell**: ↑ / ↓ and Ctrl+R recall the connection's `shell` entries; see
  `smartshell.md`.

## Behaviour details

- Recorded: Run (find), Run count, Explain of a query tab, with outcome. A Run refused
  because a field does not parse is recorded as a failed find (or count) with the parse error.
  Not recorded: the automatic run when a collection is opened from the tree (it would fill
  the history with `{}` queries), unless the setting *Record the automatic run when opening
  a collection* is on (then it is recorded like a Run; while the settings are still loading
  it is not); page changes, refresh, the background count after a find,
  and runs stopped by the user or superseded by a newer run.
- Reopening a query (Open, recent queries menu with Run, start page) records a new entry.
- Each entry: id, time, type, connection id, connection name and environment **at the time
  of the run**, database, collection, the query fields as typed (or a text for other types),
  duration, number of results (+ "more" flag), outcome and error (i18n code + server message),
  note, linked saved query.
- Entry types: `find`, `count`, `explain` are recorded now; `aggregate`, `shell`, `bulk`,
  `export`, `import` are reserved for the aggregation editor, SmartShell, bulk changes and
  import/export, which call the same recording helper.
- The list is cut to the limit, newest first; imports are merged by id (existing ids and
  invalid entries are skipped and counted), sorted by time, then cut to the limit.
- Changes are pushed to every window at once (server mode: to every browser tab of the same
  user only).
- Duration ≥ 1 s is shown in seconds with one decimal; "Slower than 1 s" means > 1000 ms.
- Ctrl+H is caught in the capture phase, so it works with the focus in a field.

## Translations

New namespace `history` (`src/shared/locales/{en,it}/history.json`): panel, scopes, filters,
type names, day labels, entry texts, note dialog, clear / unstar confirmations, import /
export, toolbar button, recent-queries menu, start page, tree item, setting. The key
`explorer:historyLater` was removed. Not translated: MongoDB option names shown in the query
line (`projection`, `sort`, `skip`, `limit`), the query texts and server error messages.

## Safety

- Read-only feature for the databases; reopening a query only runs a find / count, with the
  tab's usual read-only and access rules.
- **Clear history** asks for confirmation; removing a star (which deletes the saved query)
  asks for confirmation. Deleting a single entry does not.
- **No credentials**: entries hold query text and the connection's id, name and environment;
  never connection strings, hosts, user names or passwords. Main validates every entry
  (`history:add`, imports) and caps every text.

## Data and compatibility

- New file `history.json` in the app data folder (server mode: `users/<sha256(sub)>/`),
  `{ "version": 1, "entries": [...] }`, written atomically; writes are coalesced (one in
  flight, the latest state after it). A corrupted file starts an empty history.
- New setting `query.historyLimit` (default 1000).
- New setting `query.recordOpenRun` (default `false`; files without it read as `false`).
- Export format: `{ "format": "mongrove-history", "version": 1, "exportedAt", "entries" }`;
  a bare array of entries is accepted on import.
- Query texts are stored as typed (shell syntax): BSON values are never converted.

## Implementation notes

- Types: `src/shared/types/history.ts`. Channels `history:list|add|update|remove|clear|import`,
  event `history:changed` (`added` / `updated` / `removed` / `reset`).
- Main: `src/main/services/history/` (service + validation), `src/main/ipc/history.ts`
  (validators, handlers with a resolver), `src/main/ipc/history-library.ts` (desktop wiring:
  broadcast, limit follows the setting). Server mode: `UserData.history`
  (`src/server/users/user-data.ts`) and `src/server/ipc/history-library-ipc.ts` (per-user
  events); channel policy `user`.
- Renderer: `src/renderer/src/features/history/` — `record.ts` exports
  **`recordHistory(input)`** for other features (`type`, `connectionId`, `database`,
  `collection`, `query` or `text`, `durationMs`, `resultCount`, `hasMore`, `error`; fills the
  connection name and environment; never rejects). Runs are recorded in
  `features/query/use-query-controller.ts`. Panel `HistoryDock` / `HistoryPanel`, pure helpers
  in `history-model.ts` and `history-file.ts`.

## Tests

- `history-service.test.ts`: validation, persistence and reload, limit and trimming, notes,
  stars, removal, clear, import, corrupted files, coalesced writes, no connection details on
  disk.
- `src/main/ipc/history.test.ts`: validators, desktop wiring (broadcast, star unlinked when a
  saved query is deleted, limit setting), server mode per-user isolation and events.
- `history-model.test.ts`: scopes, search, filters, chip counts, grouping by day, query texts,
  shell code, recent queries, Alt+↑ / Alt+↓ stepping, export / import file.
- `channel-policy.test.ts`: the new channels in the server policy matrix.

## Alternatives considered

- Recording in main (QueryService): it would also catch MCP calls, but loses what the user
  typed (skip / limit fields, parse errors) and the tab context; the renderer helper is what
  other features will call.
- Sending the full list on every change: simple but heavy with 10,000 entries; changes are
  sent as deltas and `reset` triggers a reload.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — below 1200 px the docked panel floats over the main area instead of squeezing it (@manuxio)
- 2026-12-17 — setting *Record the automatic run when opening a collection* (default off);
  palette search and SmartShell recall, already implemented by their features, removed from
  the open questions (@manuxio)
