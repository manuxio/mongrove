---
title: Visual explain
slug: visual-explain
status: implemented
area: query
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Visual explain

## Summary

The Explain view of query and aggregation tabs draws the winning plan as a tree of stage
cards, with statistics, the share of time spent in each stage and the problems worth
fixing highlighted; the summary and the raw output stay available.

## Problem

The Explain view showed a one-line summary and the raw `explain("executionStats")` output.
Reading a plan meant unfolding `queryPlanner.winningPlan`, `executionStats.executionStages`
or `stages[0].$cursor` by hand, matching slot-based (SBE) stages to the query plan by
`planNodeId`, and spotting on your own that a FETCH read 5,000 documents to return 12, or
that a `$sort` spilled to disk. The shape also changes between server versions, engines,
pipelines and sharded clusters.

## User experience

- The Explain tab of a query tab and of an aggregation tab (unchanged way to open it: it
  runs automatically after a run, or with *Run explain*).
- On top, unchanged: the summary (index used or collection scan warning, plan stages, keys
  and documents examined, documents returned, execution time), the index suggestion for
  collection scans (features/index-suggestions.md) and *Run again*.
- A toolbar, which stays visible while the plan scrolls:
  - **Visual plan / Raw output** (segmented control). Visual plan is the default; Raw output
    is the existing tree of the whole explain output, labelled with the verbosity used
    (`explain("executionStats")` or `explain("allPlansExecution")`).
  - **Trial statistics of rejected plans** (switch, off by default). Turning it on or off runs
    explain again with `allPlansExecution` or `executionStats`. The choice stays with the
    tab while it is open (not saved with the tab).
- The visual plan:
  - a header *Winning plan* with the engine (*Classic engine* or *Slot-based engine*) and
    *Sharded cluster* when the plan comes from several shards;
  - a box listing the problems found in the plan, each with one sentence saying why it
    matters, or *No problems found in the plan*;
  - the reading order (*Final stage on top: each stage reads the documents of the stages
    below it*) and the tree of stage cards.
- Each stage card shows:
  - the stage name as MongoDB prints it (COLLSCAN, IXSCAN, FETCH, SORT, PROJECTION_*, LIMIT,
    SKIP, SHARDING_FILTER, EXPRESS_IXSCAN, GROUP, EQ_LOOKUP, `$cursor`, `$group`, `$lookup`,
    `$facet`, `$sort`…);
  - badges: shard name, `$facet` branch name, index name, and one warning badge per problem
    (its explanation is the badge tooltip and is listed in the problems box);
  - the estimated time (`executionTimeMillisEstimate`) on the right;
  - *Returned*, *Docs examined*, *Keys examined* when the server reports them;
  - a bar with the share of the plan's time spent in this stage alone (its time minus the
    time of its inputs), with the percentage; no bar when the whole plan took 0 ms;
  - details: key pattern, index bounds (one line per field), the stage specification of
    aggregation stages (shell syntax, shortened past 300 characters), and the MongoDB fields
    `filter`, `sortPattern`, `limitAmount`, `skipAmount`, `transformBy`, `direction`,
    `foreignCollection`, `localField`, `foreignField`, `asField`, `strategy`, `isMultiKey`
    (when true), `collectionScans`, `indexesUsed`, `mergeType`; *Spilled to disk N times*.
- Layout: a stage's inputs are drawn below it. A single input continues the same column (a
  pipeline reads as a straight column); several inputs (OR, sharded merges, `$facet`
  branches) are indented with connector lines. The input of a `$facet` continues the
  `$facet`'s column below its indented branches.
- **Rejected plans** (*N rejected plans*), collapsed by default under the tree: a button
  opens them, each with the same stage cards. Without trial statistics a note says to turn
  them on to compare the plans.
- Keyboard: the plan tree is one tab stop. ↑/↓ move between stages, → expands a stage (or
  moves to its first input), ← collapses it (or moves to the stage it feeds), Home/End go
  to the first/last stage, Enter or Space expand or collapse. Clicking a card selects it;
  the chevron left of a card expands or collapses its inputs.
- Empty state: an explain output without a recognisable plan shows *This explain output has
  no plan that can be drawn* and the raw output is still one click away.
- Loading and error states are the existing ones of the Explain view.

## Behaviour details

- Problems (thresholds are constants in the parser):
  - **Collection scan**: a COLLSCAN that examined at least 1,000 documents, or a `$lookup`
    that did collection scans and examined at least 1,000 documents.
  - **In-memory sort**: every SORT stage and every `$sort` stage (a blocking sort that no
    index provides).
  - **Examined ≫ returned**: a stage that examined at least 100 keys or documents and at
    least 10 times what it returned. Not evaluated for COUNT, COUNT_SCAN, DISTINCT_SCAN,
    EQ_LOOKUP, `$lookup`, shard merges and SHARDING_FILTER, nor for a stage already flagged
    as a collection scan.
  - **Used disk**: `usedDisk: true` or `spills` > 0.
- Output shapes read:
  - classic find: the tree of `executionStats.executionStages` (the winning plan with
    statistics), falling back to `queryPlanner.winningPlan`;
  - slot-based engine: the tree of `queryPlanner.winningPlan.queryPlan`; the statistics of
    the SBE stages in `executionStats.executionStages` are folded onto it by `planNodeId`
    (the topmost SBE stage of a node gives returned and time; index stages add keys
    examined; `fetch`/`seek`/`scan` stages add their reads as documents examined);
  - aggregation: the `stages` array, last stage on top, `$cursor` holding the query plan,
    `$facet` branches as labelled inputs; pipelines optimised into a find come in find shape;
  - sharded find: `winningPlan.shards` and `executionStages.shards`, one subtree per shard
    under the merge stage (SHARD_MERGE, SINGLE_SHARD…);
  - sharded aggregation: the `splitPipeline.mergerPart` stages on top of a SHARD_MERGE with
    one pipeline (or query plan) per shard.
- Rejected plans: with `allPlansExecution` (classic engine), every candidate of
  `executionStats.allPlansExecution` except the winner (recognised by its stages and
  indexes), with their trial statistics; otherwise `queryPlanner.rejectedPlans` without
  statistics (for the slot-based engine always, as its trial statistics are not mapped).
- When stages carry no statistics, the totals of `executionStats` (returned, time) are shown
  on the top stage.
- Time: `executionTimeMillisEstimate` includes the time of the stages below. Self time =
  time − inputs' time (never negative). For `$facet`, the inputs' time is the slowest of its
  branches and input, and the bottom stage of each branch does not count the `$facet`'s
  input again. The share is self time / the largest time in the plan.
- Very deep or cyclic outputs are cut at 100 levels.
- Numbers use the interface language (`Intl`); stage, field and index names are MongoDB
  names and are not translated.

## Translations

New keys in `results.json` under `explain.*` (en and it): `viewLabel`, `viewPlan`,
`viewRaw`, `allPlans`, `allPlansHint`, `planTree`, `planOrder`, `noPlan`, `engine.*`,
`sharded`, `issuesFound` (plural), `noIssues`, `issue.*`, `issueHint.*`, `stage.*`
(returned, docsExamined, keysExamined, time, timeValue, share, shareShort, shard, branch,
index, keyPattern, bounds, spec, spills (plural), toggle, metric, issues),
`rejected` (plural), `rejectedNoStats`, `rejectedPlan`, `rejectedShard`. `explain.rawLabel`
now takes the verbosity (`explain("{verbosity}")`); `aggregation:explain.rawLabel` is
removed (the shared view uses the results key).

Untranslated: stage names, MongoDB field names in the details, index names, key patterns,
bounds and specifications (they are MongoDB names and syntax).

## Safety

- Read-only: explain does not change data. Explain of pipelines ending with `$out` /
  `$merge` stays refused, as before.
- `allPlansExecution` runs every candidate plan for a trial period: it is off by default and
  only runs when the user turns the switch on.
- Explain runs the query (as before), with the tab's timeout and the Stop button.

## Data and compatibility

- The raw output still travels as canonical EJSON. The plan tree is display data built in
  main: counts and milliseconds as numbers, MongoDB names as strings, values (filters, key
  patterns, specifications) as shell-syntax text — it is never turned back into BSON.
- No new settings or files. Works with every server version that returns one of the shapes
  above (classic plans since MongoDB 3.x, SBE plans since 5.0/6.0).

## Implementation notes

- `src/shared/types/explain.ts`: `ExplainPlan`, `ExplainPlanNode`, `ExplainIssue`,
  `ExplainVerbosity`.
- `src/main/services/query/explain-plan.ts`: pure parser `buildExplainPlan(raw, verbosity)`;
  `QueryService.explain` and `AggregationService.explain` return `plan` next to `summary`
  and `raw`, and accept an optional `verbosity` (`executionStats` default,
  `allPlansExecution`), validated in `validateExplainRequest` /
  `validateAggregateExplainRequest` (same IPC channels; server mode uses the same
  validators and policy).
- Renderer: `src/renderer/src/features/explain/` — `ExplainResultBody` (shared by the query
  and aggregation Explain views), `ExplainSummaryView` (moved from the query feature),
  `ExplainPlanView`, `PlanTree` (`role="tree"`, `aria-activedescendant`), `PlanStageCard`,
  `plan-rows.ts` (visible rows, columns, connectors, keyboard navigation), `describe-stage.ts`
  (text equivalent of a card used as the tree item's accessible name), `display.ts` (view
  and verbosity kept in the tab state as `explainDisplay`). Plain HTML/CSS, no chart library.

## Tests

- `explain-plan.test.ts`: fixtures in `src/main/services/query/explain-fixtures/` — captured
  from a MongoDB 8 server (classic find with in-memory sort, covered index scan with
  `allPlansExecution`, fetch with filter, express plan, SBE `$group` and `$lookup`
  pushed down, classic `$facet`, optimised pipeline) and written from the documented shapes
  (SBE find with nested loop join and disk spill, sharded find, sharded aggregation with
  shards on different engines, classic `$lookup` with collection scans and `$sort` spilling).
  Fixtures are read both as plain numbers and as BSON number wrappers.
- `query-service.test.ts`, `aggregation-service.test.ts` (mongodb-memory-server): the plan is
  returned, `allPlansExecution` is passed to the server on request.
- `query.test.ts` (IPC): verbosity validation.
- `plan-rows.test.ts`: rows, columns, connectors and keyboard navigation.
- Driven in the built app with mongodb-memory-server (query tab: collection scan with sort,
  index scan with rejected plans and trial statistics, raw output, keyboard navigation;
  aggregation tab: `$lookup` + `$unwind` + `$facet` pushed down to SBE), light and dark,
  English and Italian.

## Alternatives considered

- Parsing in the renderer from the decoded raw output: rejected to keep the renderer to
  drawing, reuse the BSON-number reader of main and test the parser against the server.
- A graph or chart library (horizontal flow diagrams): a vertical list of cards is easier
  to read with long stage details, works with the keyboard and screen readers as a plain
  ARIA tree, and needs no dependency.
- Mapping SBE trial statistics of rejected plans: the SBE stages of each candidate would
  need their own `planNodeId` matching; left out, the plans are listed without statistics.

## Changelog

- 2026-12-17 — first version (@manuxio)
