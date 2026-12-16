---
title: Command palette
slug: command-palette
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Command palette

## Summary

Ctrl+K (Cmd+K on macOS) opens one search box over the window that finds, in a single list,
the app's commands, the open tabs, the collections of the open connections and the query
history (PROJECT.md §7). Enter runs, switches to or opens what is selected.

## Problem

Reaching a collection deep in the tree, a query run yesterday or an action whose shortcut
you do not remember means several clicks in different places (tree, history panel, top bar,
tab strip). With many connections and databases open this is slow, and it needs the mouse.

## User experience

- **Ctrl+K** opens the palette from anywhere in the window, also while typing in a query
  field or an editor. Ctrl+K again, Escape, the close button or a click outside closes it.
  In the browser (server mode) the browser's own Ctrl+K is not triggered.
- The search field has the focus. The list below shows groups, in this order:
  **Commands**, **Open tabs**, **Collections**, **Query history**.
- With an empty search: every available command, every open tab, the first 8 collections and
  the 8 most recent queries.
- Typing filters every group with fuzzy matching: the typed characters must appear in order
  (case and spaces ignored); the matched characters are highlighted. Best matches first.
- **Prefix filters**: starting the search with `>` shows only commands, `#` only open tabs,
  `@` only collections, `!` only query history (the rest of the text is the search). A
  hint under the list recalls them.
- Keys: ↑ / ↓ move the selection (wrapping), Page Up / Page Down move by 8, Enter runs the
  selected entry, Escape closes. The mouse selects on hover and runs on click.
- What an entry does:
  - **Command**: runs it (see the list below). Commands with a shortcut show it.
  - **Open tab**: switches to the tab. The detail shows its database and connection; the
    current tab is marked.
  - **Collection**: opens a new query tab on it, exactly like a double-click in the tree
    (newest documents, or the collection's default query). The detail shows its database
    and connection.
  - **Query history**: reopens the query exactly like *Open* in the history panel: in the
    active tab when it is on the same collection, otherwise in a new tab (connecting first
    if needed), and runs it. The query is shown on one line as in the history panel; the
    detail shows the collection, the connection and when it ran.
- Nothing matches: "Nothing matches your search." The number of results is announced to
  screen readers.

### Commands

Only actions that already exist elsewhere in the app; commands that cannot run now are not
listed.

| Command | Same as | Shown when |
|---|---|---|
| Connect… (connection manager) | *+ Connect* in the top bar | always |
| Run the query | Run (Ctrl+Enter, F5) | the active tab is a query tab |
| Refresh the tree | Refresh on each connection node | a connection is connected |
| Change the tree text size | *aA* in the sidebar | always |
| Show / Hide the query history | Ctrl+H | always |
| Close the tab | Ctrl+W (asks first when there are pending changes) | a tab is open |
| Close the other tabs | tab menu › *Close other tabs* (features/tab-close-actions.md) | two tabs or more |
| Close all tabs | tab menu › *Close all tabs* | a tab is open |
| Next tab / Previous tab | Ctrl+Tab / Ctrl+Shift+Tab | two tabs or more |
| Move the current tab to a new window | tab menu | desktop app, two tabs or more |
| New window | File › New window (Ctrl+Shift+N); a new browser tab in server mode | always |
| Switch to light / dark theme | theme button in the top bar | always |
| Open settings | Ctrl+, | always |
| MCP | user menu › MCP | server mode |
| Administration | user menu › Administration | server mode, administrators |

## Behaviour details

- Collections come only from what the tree has already loaded (expanded databases of
  connected connections); the palette never queries the server. System collections are
  left out; views are listed.
- Query history entries are those that can be reopened in a query tab (find, count,
  explain on a collection), newest first; the same query on the same collection appears
  once (its newest run). The 300 newest distinct queries are searched.
- Search text is matched against the entry's label (command name, tab title, collection
  name, query text). It is also matched, with a lower rank and no highlight, against
  `database.collection`, the connection name and, for history, the note.
- Ranking: a contiguous match beats a scattered one; matches at the start of a word (after a
  separator or a camelCase hump) and at the start of the label rank higher; shorter labels
  win among equals; ties keep the group's natural order. At most 50 entries per group while
  searching.
- The list is a fixed height and scrolls to keep the selection visible. Typing resets the
  selection to the first entry.
- Running an entry closes the palette first.

## Translations

New namespace `palette` (`src/shared/locales/{en,it}/palette.json`): title, field and list
labels, group names, details, command names, shortcut hints, hint line, empty state and
result count (ICU plural). The prefix characters (`>`, `#`, `@`, `!`) and the query texts are
not translated.

## Safety

The palette only runs actions available elsewhere, with their usual confirmations (closing a
tab with pending changes still asks). It changes no data and sends nothing to the server by
itself; reopening a history entry runs a read query, like *Open* in the history panel.

## Data and compatibility

No new settings, files or IPC channels. Query texts are shown as recorded (shell syntax);
no BSON value is converted.

## Implementation notes

- `src/renderer/src/features/palette/`: `palette-model.ts` (pure fuzzy matching, prefix
  parsing, ranking, highlight segments), `palette-sources.ts` (pure builders of collection and
  history entries), `usePaletteCommands.ts` (the command list), `palette-store.ts` (open
  state and the Ctrl+K test), `CommandPalette.tsx` and `PaletteOption.tsx` (UI).
- Built on the shared `Dialog` and `SearchField`. The search field is a `combobox` with
  `aria-activedescendant` pointing into a `listbox` of `option`s grouped with `group` /
  `aria-labelledby`.
- The shortcut is a capture-phase `keydown` listener on `window` that calls
  `preventDefault()` and `stopPropagation()`, so editors do not see Ctrl+K.
- Mounted once in `App.tsx` (it needs the theme state for the theme command).

## Tests

Unit tests (Vitest): fuzzy matching and scoring, word-start preference, prefix parsing,
grouping, limits and ranking, highlight segments, ↑ / ↓ wrapping, the shortcut test, and the
collection and history entry builders (ordering, connected connections only, deduplication,
non-reopenable entries left out).

## Alternatives considered

- Fetching every collection of every connection so the palette lists them all: it would
  put load on servers with many databases each time the palette opens; the tree's cache is
  enough and stays in step with what the user sees.
- A separate overlay without the dialog header: the shared `Dialog` keeps focus trapping,
  Escape and the look consistent (features/ui-consistency.md).

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — *Close the other tabs* and *Close all tabs* commands (features/tab-close-actions.md) (@manuxio)
- 2026-12-16 — *Users and roles: ‹connection›* command per connected connection (features/users-and-roles.md) (@manuxio)
- 2026-12-16 — *Server status: <connection>* and *Profiler and slow queries: <database>* commands (features/server-status.md, features/profiler.md) (@manuxio)
- 2026-12-16 — *Update documents in ‹collection›…* and *Delete documents in ‹collection›…* commands for the active collection tab when it can be changed (features/bulk-changes.md) (@manuxio)
