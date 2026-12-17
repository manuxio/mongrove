---
title: Aggregation editor
slug: aggregation-editor
status: implemented
area: aggregation
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Aggregation editor

## Summary

An aggregation tab that builds a pipeline stage by stage. Each stage can be enabled or
disabled and has its own editor and an input/output preview of the first N documents. The
whole pipeline runs with the same result views as the query tab. It covers PROJECT.md §5
(Phase 3 of the roadmap).

## Problem

Writing a long pipeline as one array in a text field is hard to debug. You cannot see what a
single stage receives or produces, switch a stage off for a moment, or reorder stages without
editing brackets. `$out` and `$merge` write data, so running them by mistake is dangerous.

## User experience

### Opening an aggregation tab

- From the tree, the collection context menu has **Open aggregation editor**. The new tab
  starts with one empty `$match` stage.
- From a query tab, **Open query in… → Aggregation editor** converts the query into
  stages, in the order find applies them:
  - filter → `$match` (always present, `{}` when empty);
  - sort → `$sort`;
  - skip → `$skip`;
  - limit → `$limit`;
  - projection → `$project`.
  Empty fields, `{}` and a skip or limit of 0 do not create a stage. The texts are kept
  exactly as typed.
- From the history panel, an `aggregate` entry has an **Open** button. It opens the pipeline
  in a new aggregation tab and connects silently if needed. The pipeline runs at once,
  unless it ends with `$out`/`$merge`.
- The tab title is "Aggregate: ‹collection›". The tab is saved with the session and can be
  dragged between windows like the other tabs.

### Layout

Toolbar on top, then three columns, then the result panel.

The columns and the result are resizable: drag the splitters between the columns (stage list,
stage editor, preview) and the one above the result, or focus one and use the arrow keys
(Shift for larger steps, Home / End). The stage editor keeps at least 240 px and the result
at least 192 px. Sizes are kept in localStorage and shared by every aggregation tab.

1. **Stage list** (left).
   - Each row has an enable checkbox, the operator, and the stage name or a one-line
     summary of its body. A red dot marks a stage that does not parse.
   - Each row has *Move up* / *Move down* buttons and can be dragged to a new position.
   - Each row has a context menu: enable/disable, move up/down, duplicate, delete.
   - Keyboard: ↑/↓ select, Alt+↑/↓ move, Delete removes the selected stage.
   - Deleting a stage (Delete button, Delete key or the context menu) always asks for
     confirmation first, naming the stage number, operator and label.
   - **Add stage** opens the operator menu. The new stage is inserted after the selected one
     and filled with the operator's template.
2. **Stage editor** (middle).
   - Operator selector, stage title, **Rename** (inline form; empty name = summary) and
     **Delete**.
   - The code editor takes the stage body in shell syntax, e.g. `{ status: "A" }` for
     `$match` or `20` for `$limit`. The body is validated as you type (debounced): the status
     line shows "Valid" or the parse/shape error with its position.
   - Changing the operator replaces the body with the new template only when the body was
     still the old template (or empty).
3. **Preview** (right).
   - *Input* shows the documents entering the selected stage; *Output* shows the documents
     leaving it.
   - Size selector N (3, 5, 10, 20, 50) and a refresh button.
   - The preview runs automatically, debounced, when the relevant stages or options change.
   - States: no stage selected, skipped (see below), invalid pipeline, running with Stop,
     error, cancelled, empty, and documents shown read-only.

### Toolbar

- **Run** (Ctrl+Enter / F5), with **Run count** in its split menu.
- **Stop** for the running operations.
- **Load pipeline** / **Save pipeline**.
- Query history toggle.
- **Copy** (shell syntax or JSON).
- **Paste**.
- **Options** popover, with a badge counting the options changed from the defaults:
  - `allowDiskUse` switch (on by default);
  - `collation`: a document in shell syntax, e.g. `{ locale: "en", strength: 2 }`;
  - `hint`: an index name (`status_1`, quoted or not) or a key pattern (`{ status: 1 }`);
  - `let`: a variables document the stages read as `$$name` (MongoDB 5.0+);
  - `bypassDocumentValidation` switch, sent only with `$out` / `$merge` runs;
  - **Reset to defaults**.
  The text fields are validated as you type. An invalid option blocks Run and previews and
  marks the button. Empty = not sent.
- Read preference and timeout (maxTimeMS) selectors, as in the query tab.

### Result panel

Three tabs:

- **Result**: Tree/Table views, pagination (page size, previous/next, range), an on-demand
  **Count** link and "Took N ms".
- **Query code**: the pipeline as mongosh code and in the driver languages of the query tab
  (Node.js, Python, PHP, C#, Java, Rust, Go, C, C++).
- **Explain**: runs `explain('executionStats')` after a run and shows the same summary as
  the query tab (winning plan, stages, keys and documents examined, time), the visual plan
  and the raw output (features/visual-explain.md).

### Load, save, copy and paste

- **Save pipeline** asks for a name and an optional multi-line **Description**, and stores
  every stage (including disabled ones) with its name, plus the Options, in the saved-queries
  library, scoped to the collection or global. When the name matches an existing pipeline
  (the "will be replaced" hint), the description is prefilled from it until the user types
  one.
- **Load pipeline** lists the pipelines saved for this collection, then the global ones; each
  shows its description (muted, up to two lines; the full text on hover) and the search also
  matches it. **Edit description** opens an inline text area with *Save* / *Cancel*; saving
  writes the pipeline again by id with its name, scope, stages and Options unchanged.
  Loading replaces the current stages and Options.
- **Copy** puts the enabled stages on the clipboard as a shell array or as relaxed
  Extended JSON.
- **Paste** opens a dialog with a code field. It accepts a shell or JSON array of stages, or
  a single stage, shows the parse result live, and offers *Append* or *Replace*. Closing it
  (Escape, close button, click outside, *Cancel*) with text in the field asks *Discard
  changes?*; an empty field closes at once.

## Behaviour details

- A run sends only the enabled stages, in order. The page is fetched with `$skip` +
  `$limit pageSize+1` appended (the extra document tells whether there is a next page).
- Preview of stage S:
  - *input* runs the enabled stages before S;
  - *output* runs them plus S;
  - in both cases with `$limit N` appended (N ≤ 100).
- A disabled stage's output preview shows "skipped: the stage is disabled".
- An `$out`/`$merge` stage's output preview shows "skipped: write stages never run in
  previews". The main process also refuses `$out`/`$merge` in previews, count and explain.
- `$out`/`$merge` must be the last enabled stage, otherwise the pipeline is invalid.
- Count runs on demand: the enabled pipeline plus `$count`. Previews never count.
- Results are read-only. Documents produced by a pipeline are not stored documents, so
  there is no editing in the result views.
- History: every run is recorded with type `aggregate`; its text is the enabled pipeline in
  shell syntax. Runs that fail validation are recorded as errors.
- Field autocompletion (from `useFieldCompletion`) is offered:
  - in `$match` (filter completion), `$sort` (sort completion) and `$project` (projection
    completion);
  - only while every earlier enabled stage keeps the document shape (`$match`, `$sort`,
    `$limit`, `$skip`, `$sample`).
  After a stage that reshapes documents, the collection's field names would be wrong, so
  completion is off.
- Limits: 500 stages; each body up to the query text limit; previews up to 100 documents.
- All operations use the query-service operation ids and are cancellable (`killOp` on the
  server). They respect the tab's timeout, read preference and Options (`allowDiskUse`,
  `collation`, `hint`, `let`). Main parses the option texts again with the same safe parser
  as the stages and refuses invalid ones (`aggregation:errors.invalidOptions`).
- The Options are kept with the tab (session restore, dragged tabs), saved with a pipeline
  and applied again when it is loaded. Query code includes them.

## Translations

All texts are in the `aggregation` namespace (`src/shared/locales/{en,it}/aggregation.json`).
These stay untranslated: stage operators (`$match`, `$out`, …), MongoDB syntax in the
placeholders, and language names in the code view.

## Safety

- A run whose pipeline ends with `$out` or `$merge` asks for explicit confirmation. The
  dialog names the target `database.collection`.
- On connections with typed confirmation, the user must type the target collection name.
  The main process checks the name again and refuses the run without it.
- While the tab is read-only-locked, the dialog explains that writing is blocked and offers
  no run button.
- Write runs use read preference `primary`.
- Server mode:
  - aggregate, preview, count and explain need read access to the connection;
  - `$out`/`$merge` runs need write access;
  - cancel is per user.
- Load: previews are small (`$limit` N ≤ 100); pages are limited by the page size; long runs
  can be stopped and are bounded by maxTimeMS.

## Data and compatibility

- Stage bodies are parsed with `ejson-shell-parser` (no `eval`). Documents travel as
  canonical EJSON, so every BSON type is preserved.
- Saved pipelines live in the existing `saved-queries.json` under a new `pipelines` list
  (`{ id, name, ref, description, stages: [{ operator, body, enabled, name }], options? }`).
  Older files without the list load with an empty list; pipelines saved without
  `description` / `options` load with an empty description and the default Options.
  Descriptions are up to 2,000 characters; the option texts share the stage body limit.
  Deleting a saved item removes it from either list.
- No minimum server version beyond the stages used (`$merge` needs MongoDB 4.2).

## Implementation notes

- Shared code:
  - `src/shared/aggregation/`: operator catalogue and templates, stage/pipeline parsing,
    shell/JSON formatting, the mongosh code, and the driver-language code generators
    (`code/`), which reuse the query code converters.
  - Types: `src/shared/types/aggregation.ts`.
- Main process:
  - `AggregationService` (`src/main/services/aggregation/`);
  - IPC channels `aggregation:aggregate|preview|count|explain|write|cancel`, with validators
    in `src/main/ipc/aggregation.ts`;
  - `library:savePipeline`.
- Server mode: one `AggregationService` per user, and channel policies as described under
  Safety.
- Renderer:
  - `src/renderer/src/features/aggregation/` (state reducers, store, actions, controller,
    components);
  - new tab kind `aggregation`.

## Tests

- `src/main/services/aggregation/aggregation-service.test.ts` (against
  `mongodb-memory-server`) covers:
  - pages, previews, count and explain;
  - BSON preservation;
  - refusal of write stages outside `write`;
  - `$out` and `$merge` runs;
  - typed confirmation;
  - cancellation and timeouts.
- `src/shared/aggregation/*.test.ts` covers:
  - stage parsing and shapes;
  - every template parses;
  - copy/paste round-trips (shell and JSON);
  - mongosh and driver-language code.
- `src/renderer/src/features/aggregation/state.test.ts` covers:
  - stage reducers and preview plans;
  - superseded and cancelled operations;
  - snapshots;
  - conversion of a query into stages.
- Also covered: library pipelines, channel policies and tab snapshots.

## Alternatives considered

- **One text field for the whole pipeline**: simpler, but it gives no per-stage preview or
  enable/disable. It stays available through Copy/Paste.
- **Running previews on the result of the previous preview**: wrong, because previews are
  limited. Each preview reruns the stages from the collection, with `$limit` at the end.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — the stage editor wraps long lines (@manuxio)
- 2026-12-16 — Options popover: allowDiskUse, collation, hint, let, bypassDocumentValidation (@manuxio)
- 2026-12-16 — saved pipelines keep a description (editable from Load pipeline) and the Options (@manuxio)
- 2026-12-16 — resizable columns and result panel (@manuxio)
- 2026-12-16 — deleting a stage asks for confirmation (@manuxio)
- 2026-12-17 — closing *Paste pipeline* with a pasted text asks *Discard changes?* (@manuxio)
- 2026-12-17 — Explain shows the visual plan (stage cards, problems, rejected plans) with the raw output as a toggle, and can ask for `allPlansExecution` (features/visual-explain.md) (@manuxio)
