---
title: The tree follows the selected tab
slug: tree-follows-tab
status: implemented
area: explorer
authors: ["@manuxio"]
created: 2026-12-19
since:
issue:
pr:
superseded_by:
---

# The tree follows the selected tab

## Summary

When a tab is selected, the side tree shows where that tab belongs: it expands down to the
tab's collection (or bucket, database or connection entry), selects it and scrolls it into
view.

## Problem

With many tabs on several connections and databases, it is easy to lose track of which
database a tab is on, and finding its collection in the tree to open its context menu
(indexes, export, statistics…) means expanding and scrolling by hand.

## User experience

- Select a tab (click, Ctrl+Tab, the tab shortcuts, or opening a new tab): the tree expands
  the tab's connection, database and group, selects the matching node and scrolls it into
  view if needed.
- The keyboard focus stays where it was (on the tab or in the editor): only the tree's
  selection moves.
- No setting: the tree always follows the selected tab.

## Behaviour details

What each tab selects in the tree:

| Tab | Tree node |
|---|---|
| Query, Indexes, Aggregation, Collection statistics, Schema | The collection (under *Collections* or *System*) |
| Query on `<bucket>.files` / `<bucket>.chunks` | The GridFS bucket |
| GridFS | The bucket (under *GridFS*) |
| SmartShell, Profiler, Database statistics | The database (SmartShell: its current database when the tab is selected) |
| Users and roles of one database | The database |
| Users and roles of every database | *Users and roles* of the connection |
| Server status | *Server status* of the connection |

- Nodes not loaded yet load as they are expanded (the same lazy loading as a manual
  expansion); the node is selected once its data arrive.
- Only the ancestors of the node are expanded; nothing is collapsed.
- If the collection or database no longer exists, the closest ancestor that does is
  selected (the database, or the connection). If loading the databases or the database's
  contents fails, the connection or the database is selected and the error row shows as
  usual.
- If the tab's connection is not connected, nothing is expanded.
- With a search filter in the tree, a node the filter hides is not shown: the filter is not
  cleared.
- Selecting another tab before the node is shown cancels the previous one: only the
  latest tab is followed.
- Each window's tree follows that window's tabs.

## Translations

None: no new interface text.

## Safety

Read-only: it only expands and selects tree nodes. The data it loads are the same as a
manual expansion (database list, database contents); it never loads index lists.

## Data and compatibility

Nothing stored: the expansion is the tree's usual in-memory state.

## Implementation notes

- `explorer/reveal.ts` (pure): `revealTargetOfTab` maps a tab to the node it stands for;
  `revealStep` returns, from the data loaded so far, the ancestors to expand and the node to
  select (or that it must wait), with the fallbacks above.
- `explorer/store.ts`: `revealTarget` and `reveal()`; `startExplorerTabSync()` (started by
  `useAppSync`) sets the target when `activeTabId` changes.
- `ExplorerTree`: an effect applies the steps as the data arrive, then selects the row and
  scrolls it into view with the virtualizer.

## Tests

`explorer/reveal.test.ts`: the target of every tab kind; the waiting steps; for every kind of
node, that following the steps on the real tree model (`buildTree` + `flattenTree`) ends
with the node visible and selected; fallbacks for missing nodes, failed loads and
disconnected connections.

## Alternatives considered

- A "link with tab" toggle button in the tree header, as some IDEs have: left out until
  someone asks for it; following is what the tree is expected to do.
- Following also the SmartShell's `use <db>` while its tab stays selected: left out, to keep
  the tree still while the user types.

## Changelog

- 2026-12-19 — first version (@manuxio)
