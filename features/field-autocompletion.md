---
title: Field name autocompletion
slug: field-autocompletion
status: implemented
area: query
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Field name autocompletion

## Summary

While typing in the Query, Projection and Sort fields, Mongrove suggests the field names of
the collection (nested ones as dotted paths) with their BSON types, taken from a random
sample of documents, and the query operators after a `$`. A field used in a query that the
sample does not contain gets a non-blocking warning with a "did you mean" suggestion
(PROJECT.md §18).

## Problem

Field names have to be remembered or copied from a result. A typo (`customerID` instead of
`customerId`) silently returns no documents, and nothing tells the user why.

## User experience

- Focusing a Query, Projection or Sort field reads a sample of the collection in the
  background (once per collection; see *Behaviour details*).
- Typing where a key is expected — after `{` or `,`, unquoted or inside quotes — opens a
  list under the caret: field names on the left, their BSON types on the right
  (`string · int`). Hovering an entry shows in how many sampled documents the field appears.
- At the top level the list shows full dotted paths (`address.city`); inside the value of a
  field (`{ address: { | } }`) it shows the names relative to that field (`city`).
- Typing `$` lists the operators that fit there: `$and`, `$or`, `$expr`, … at the top level;
  `$gt`, `$in`, `$regex`, `$exists`, … inside a field's value; `$slice`, `$elemMatch`,
  `$meta` in a projection; `$meta` in a sort.
- Keys: **↓ / ↑** move, **Enter** or **Tab** accept, **Esc** closes, **Ctrl+Space** opens the
  list at the caret. Clicking an entry accepts it. While the list is closed every key keeps
  its usual meaning (Enter adds a line, Tab moves focus).
- **Ctrl+Enter** / **F5** still run the query; keys with **Alt** (query history) close the
  list and do what they did before.
- The footer of the list shows how many documents were sampled, or "Sampling documents…"
  with a spinner, or an error, and a **Refresh** button that samples the collection again.
- Under a field, a warning (amber, does not block running) lists each field used in it that
  does not appear in the sampled documents: *"customerID" does not appear in the sampled
  documents. Did you mean* `customerId`. Clicking the suggestion replaces the key in the
  text (undo with Ctrl+Z).

## Behaviour details

- The sample is `$sample` with 500 documents (1–1000 accepted by the service),
  `maxTimeMS` 5000, the connection's read preference, comment `mongrove:schema-sample`.
  Views and time series are sampled the same way.
- The service returns only field paths, BSON type names (`$type` aliases) and counts:
  never values.
- Arrays are walked through without indexes: `items: [{ sku }]` gives `items` (array) and
  `items.sku`. Walking stops at 12 levels and at 2000 distinct paths (the list then says
  some fields are not listed).
- The sample is cached in the renderer per connection + database + collection, shared by
  every tab and field of that collection; Refresh replaces it. It is dropped when the
  connection is closed, fails or reconnects. A failed sample is retried on the next focus.
- Suggestions: names starting with the typed text first, then names with a dotted segment
  starting with it, then names containing it (case-insensitive); shallower paths first;
  at most 100 entries. Fields are offered only where field names are valid; operators only
  after a `$` (or where no field name fits, e.g. inside `$not`).
- Contexts: inside `$and` / `$or` / `$nor` elements the keys are top-level fields again;
  inside `$elemMatch` they are the array elements' fields; inside `$expr`, `$where`
  functions, arrays of values and function calls nothing is suggested.
- Accepting an unquoted key that is not a valid identifier (dotted paths, spaces) inserts it
  in double quotes; inside quotes only the text between the quotes is replaced.
- Paste and programmatic changes (history recall) never open the list; deleting updates an
  open list but does not open it.
- Warnings appear 600 ms after typing stops. Array indexes (`items.0.sku`) and positional
  operators (`items.$`) are ignored when checking. No warning is shown when the sample is
  empty (empty collection) or truncated. The suggestion is the sampled field with the same
  name ignoring case, otherwise the closest one by edit distance (adjacent swaps count as
  one edit; at most 1 edit for names up to 4 characters, 2 up to 10, 3 beyond), among the
  fields at the same level.

## Translations

Namespace `autocomplete` (`src/shared/locales/{en,it}/autocomplete.json`): list label,
"operator", presence tooltip, sampling / failed / sampled (ICU plural) / truncated, Refresh
and its tooltip, the unknown-field warning, "Did you mean" and the suggestion button's
label. Field names, operator names and BSON type names are MongoDB syntax and stay
untranslated.

## Safety

- Read-only: one `$sample` aggregation, no writes. In server mode the channel needs read
  access to the connection.
- Load: at most 1000 documents, 5 s server time limit, loaded only when a field gets focus,
  once per collection until Refresh.

## Data and compatibility

- No values cross IPC: only paths, type names and counts (plain JSON).
- Nothing is stored on disk; no new settings.
- `$sample` needs MongoDB 3.2+.

## Implementation notes

- Main: `SchemaService` (`src/main/services/schema/schema-service.ts`), channel
  `schema:sample` (`SchemaSampleRequest` → `SchemaSample`, `src/shared/types/schema-sample.ts`),
  handler in `src/main/ipc/schema.ts`; server mode registers the same handler with policy
  `read(byConnectionId)`.
- Shared, pure (`src/shared/query/completion/`): a tolerant scanner for shell syntax
  (`completionContext`, `scanKeys`), suggestions (`completionItems`, `applyCompletion`),
  operator lists and the unknown-field check (`unknownFields`, `closestName`).
- Renderer (`src/renderer/src/features/autocomplete/`): `schema-cache.ts` (zustand cache,
  invalidation on connection status), `useFieldCompletion` (keyboard, popup, warnings) for
  any shell-syntax textarea, `CompletionPopup` (portal, positioned at the caret with a mirror
  element), `UnknownFieldWarnings`. `ShellField` takes an optional
  `completion={{ target, kind }}`.
- The aggregation editor can reuse `useFieldCompletion` with its own textarea; for stage
  bodies whose keys are not fields it can use the shared functions with its own scope rules.

## Tests

- `schema-service.test.ts` (mongodb-memory-server): paths, type names of every BSON type,
  counts per document, arrays, views, sample size, missing collection, not-connected, path
  limit; no values in the result.
- `completion.test.ts`: key contexts (quoted, unquoted, nested, `$or`, `$elemMatch`, `$not`,
  opaque values, comments, regexes), suggestions and ranking, quoting, unknown fields and
  suggestions, edit distance.
- `schema-cache.test.ts`: caching, refresh, error retry, invalidation and stale answers.
- `schema.test.ts` (IPC validation) and the server channel-policy matrix.

## Alternatives considered

- Monaco-based fields: much heavier for one-line fields, and the fields already share the
  shell-syntax parser.
- Server-side schema analysis (`$objectToArray` pipelines): harder to read and to limit than
  walking 500 documents in main, and it would still need the type mapping.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — the sample also feeds the field-name hint of an empty result (features/error-states.md) (@mongrove-maintainers)
