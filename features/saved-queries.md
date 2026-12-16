---
title: Saved queries and default query
slug: saved-queries
status: implemented
area: query
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Saved queries and default query

## Summary

Queries can be saved by name in a local library, for one collection or for every collection,
and loaded again from the query tab toolbar. A collection can have a **default query** that is
filled in and run when the collection is opened.

## Problem

The same filters are typed again and again ("failed orders of today", "calls longer than 10
minutes"). Opening a collection always shows its newest documents, even when a specific query
is always the first thing one runs there.

## User experience

- Query tab toolbar (PROJECT.md §4), after Run: **Load**, **Save**, **Default query ▾**,
  **History** (see `query-history.md`).
- **Save** (enabled when the fields are valid) opens a dialog: **Name** and **Available on**:
  *This collection (name)* or *Every collection*. A hint says when an existing saved query
  with the same name and scope will be replaced. Enter saves.
- **Load** opens a dialog listing this collection's saved queries first, then the global ones,
  each by name with a scope badge and its query on one line; a search field filters by name
  and query text. Per query: **Load** (fills the fields), **Load and run** (also on
  double-click) and **Delete…** (confirmation). Empty state: "No saved queries".
- Saved aggregation pipelines (`aggregation-editor.md`) use the same library with their own
  Save / Load dialogs: a pipeline also has an optional **Description** (entered when saving,
  edited in place from the Load dialog) and stores the editor's Options.
- **Default query ▾**: *Use the current query as default* (enabled when the fields are valid),
  *Remove the default query* (enabled when one is set); a label at the top says when a default
  is set.
- **History star**: the star of a history entry opens the same Save dialog with that entry's
  query; the entry then shows "Saved as …" and a filled star.

## Behaviour details

- A saved query holds the five fields of the query tab (query, projection, sort as typed in
  shell syntax, skip, limit). Read preference and timeout are not saved.
- Collection scope matches the **database and collection names on any connection**, so a
  query saved on production is available on the same collection of the test connection.
  Global queries are offered on every collection.
- Saving with the name of an existing query in the same scope (and collection) replaces it,
  keeping its id and creation date.
- **Default query**: one per database + collection name (any connection). When set, opening
  the collection from the tree fills the fields with it instead of the usual
  `sort { _id: -1 }` and runs it. Without one, the behaviour is unchanged.
- Deleting a saved query turns off the star of the history entries linked to it.
- Changes appear at once in every window (server mode: every browser tab of the same user).
- Up to 5,000 saved queries; names up to 200 characters.

## Translations

New namespace `library` (`src/shared/locales/{en,it}/library.json`): toolbar buttons and
tooltips, default-query menu, Save and Load dialogs, delete confirmation.

## Safety

- No data changes in MongoDB. Loading a query does not run it unless *Load and run* is chosen;
  the default query runs like the usual automatic first run of a tab (a read).
- Deleting a saved query asks for confirmation.
- Only query text is stored: no connection details or credentials.

## Data and compatibility

- New file `saved-queries.json` in the app data folder (server mode:
  `users/<sha256(sub)>/`): `{ "version": 1, "queries": [...], "defaults": [...] }`, written
  atomically; invalid entries are dropped on load.
- Query texts are stored as typed: BSON values keep their shell syntax (`ObjectId("…")`,
  `ISODate("…")`).

## Implementation notes

- Types: `src/shared/types/library.ts`. Channels `library:get|save|delete|setDefault`, event
  `library:changed` (the whole library, it is small).
- Main: `src/main/services/library/library-service.ts`, `src/main/ipc/library.ts`; desktop
  wiring with the history in `src/main/ipc/history-library.ts`; server mode
  `UserData.library`, policy `user`.
- Renderer: `src/renderer/src/features/library/` (store, Save / Load dialogs, toolbar group);
  `openQueryTab` (`features/tabs/store.ts`) applies the default query.

## Tests

- `library-service.test.ts`: save (collection / global), replace by name, update by id,
  delete, default queries set / replaced / removed, change events, invalid stored data.
- `src/main/ipc/history.test.ts`: validators, star unlinked on delete, per-user libraries in
  server mode.

## Alternatives considered

- Keying collection scope by connection id: safer against same-named collections with a
  different meaning, but loses the most common use (same query on test and production).

## Open questions

- Aggregation pipelines will be saved in the same library (`type: 'aggregate'`) when the
  aggregation editor exists.
- Renaming a saved query from the Load dialog.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — saved pipelines: description (set on save, editable from Load) and Options (@manuxio)
