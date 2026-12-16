---
title: Tab close actions
slug: tab-close-actions
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Tab close actions

## Summary

The tab context menu offers the classic bulk close actions: close the other tabs, the tabs
to the right or left, the tabs of other collections, databases or connections, and all tabs.

## Problem

With many tabs open on several connections, databases and collections, closing them one by
one (close button, middle click, Ctrl+W) is slow. Desktop users expect the bulk actions
browsers and editors offer on a tab.

## User experience

- Right-click a tab, or focus it and press Shift+F10 (or the context-menu key), to open its
  menu. The items, in order:
  1. *Move to new window* (desktop app only, unchanged) — separator
  2. *Close tab*, *Close other tabs*, *Close tabs to the right*, *Close tabs to the left* —
     separator
  3. *Close tabs of other collections*, *Close tabs of other databases*, *Close tabs of
     other connections* — separator
  4. *Close all tabs*
- An action that would close nothing is shown disabled (for example *Close tabs to the left*
  on the first tab, or every bulk action except *Close all tabs* with a single tab).
- The command palette (Ctrl+K) also offers *Close the other tabs* (two tabs or more) and
  *Close all tabs* (a tab is open), applied to the active tab.

## Behaviour details

"The clicked tab" is the tab whose menu was opened. Positions are those of the tab strip of
the window (each window has its own tabs).

| Action | Closes |
|---|---|
| Close tab | the clicked tab (as the close button) |
| Close other tabs | every tab except the clicked one |
| Close tabs to the right | the tabs after the clicked one in the strip |
| Close tabs to the left | the tabs before the clicked one in the strip |
| Close tabs of other collections | every tab not on the clicked tab's collection (same connection, database and collection name); SmartShell tabs, having no collection, are closed |
| Close tabs of other databases | every tab not on the clicked tab's connection and database |
| Close tabs of other connections | every tab not on the clicked tab's connection |
| Close all tabs | every tab |

- Query, index and aggregation tabs belong to their collection. A SmartShell tab belongs to
  its connection and its current database (`use <db>` changes it), but to no collection: on a
  SmartShell tab *Close tabs of other collections* is disabled (it has no collection to keep;
  hiding it would make the menu change shape between tabs).
- After a bulk close the active tab stays active if it is still open; otherwise the clicked
  tab becomes active. *Close all tabs* leaves the empty state.
- Every closed tab goes through the same clean-up as a single close: its aggregation,
  document and pending-change state is dropped and a SmartShell tab ends its shell session.

## Translations

Keys under `tabs:menu.closeAction.*` (`others`, `right`, `left`, `otherCollections`,
`otherDatabases`, `otherConnections`, `all`), and `palette:command.closeOtherTabs` /
`palette:command.closeAllTabs`, in English and Italian. The tab strip's keyboard hint
mentions that the menu closes several tabs.

## Safety

- Closing tabs never changes data, but it can lose pending inline document changes. Each
  tab to close that has pending changes is shown in turn and asks the usual *Commit /
  Discard / Cancel* question (the same as closing it alone). Commit and discard are per tab,
  so one question per dirty tab is the only honest choice; tabs without pending changes are
  not asked about. *Cancel* stops the whole action: no tab is closed (changes already
  committed or discarded for earlier tabs stay so).
- No server load.

## Data and compatibility

No new settings or files. Closed tabs are not remembered for reopening.

## Implementation notes

- `tabsToClose(tabs, clickedId, action)` and `closeTabsById` in
  `src/renderer/src/features/tabs/tabs-logic.ts` (pure).
- `closeTabs(ids, activate)` in the tabs store shares the per-tab clean-up with `closeTab`.
- `requestCloseTabs(clickedId, action)` in `close-guard.ts` runs the pending-changes
  questions, then closes.
- `TabCloseMenuItems.tsx` renders the items; it is mounted only while the menu is open.

## Tests

Unit tests for `tabsToClose` (every action, SmartShell tabs, first / last / single tab,
unknown tab), `closeTabsById` (active tab rules) and `requestCloseTabs` (questions per
dirty tab, Cancel closes nothing, shell sessions ended).

## Alternatives considered

- One question for all dirty tabs ("N tabs have pending changes: Discard all / Cancel"):
  rejected, it cannot offer *Commit* sensibly (each commit can fail on its own) and it would
  add a second dialog with different rules.
- Hiding *Close tabs of other collections* on a SmartShell tab: rejected in favour of
  disabling it, so the menu keeps the same shape on every tab.

## Changelog

- 2026-12-16 — first version (@manuxio)
