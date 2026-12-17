---
title: Charts from queries and aggregations
slug: query-charts
status: implemented
area: results
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Charts from queries and aggregations

## Summary

A **Chart** view next to Result, Code and Explain in query and aggregation tabs: pick a
chart type and the fields to plot, and Mongrove draws the documents of the current query
(up to a maximum number, in a chosen order): time series, histogram, bars, scatter,
day × hour heatmap and single value.

## Problem

To see how a value evolves over time, how it is distributed or which categories dominate,
users export documents to a spreadsheet or write a `$group` pipeline and read numbers.
Mongrove already has the query; plotting its documents should be one click away.

## User experience

### Where

- Query tabs and aggregation tabs get a **Chart** tab after Result (Result · Chart · Code ·
  Explain). Palette command **Show as chart**.
- The view: a settings column on the left (collapsible), the chart on the right, and a
  bar above the chart with **Refresh**, the documents read (*1,000 documents plotted · 2
  without a value skipped*), **Table** (the data behind the chart), and **Export** (PNG,
  SVG, CSV of the chart data).

### Settings

1. **Data**: **Max documents** (default 1,000; 1–100,000) and **Sort** (a field and
   ascending/descending; default: the query's sort, or for time series the X field
   descending so the *latest* documents are read). The filter, projection and collation
   are the query's; for aggregations, the pipeline (a `$limit` is added after it; a
   `$sort` too when a sort is chosen). `$out`/`$merge` pipelines cannot be charted
   (message).
2. **Chart type** (cards with an icon):
   - **Time series**: X = a date field; Y = *Count of documents* or a numeric field.
     Grouping: *None* (one point per document) or a time bucket (*Auto*, minute, hour,
     day, week, month) with an aggregate (count, sum, average, min, max). Style: line,
     points, line + points, area, bars. Optional **Split by** a category field (top 8
     values, the rest as *Other*): one series each.
   - **Histogram**: a numeric (or date) field; bins *Auto* (Freedman–Diaconis, 5–100) or a
     number of bins.
   - **Bars**: a category field (string, boolean, number, ObjectId… compared as values);
     Y = count or an aggregate of a numeric field; **Top N** (10 default, 5/20/50) + *Other*;
     sort by value or by label; vertical or horizontal. Array fields: each element counts.
   - **Scatter**: X and Y numeric or date fields; optional **Color by** a category field
     (top 3 values + *Other*, see colours below).
   - **Heatmap (day × hour)**: a date field; cells = count (or an aggregate of a numeric
     field) per weekday × hour; time zone *Local* or *UTC*.
   - **Single value**: count, or sum / average / min / max / latest of a numeric field,
     shown as a large number with the field and the number of documents.
3. **Fields** come from the documents read (dotted paths for sub-documents, with their
   types and how many documents have them); the field pickers only offer fields of a
   suitable type, and a field can also be typed.

The chart updates as settings change (data is read again only when the data settings or
the query change). Settings are kept with the tab (and restored with it).

### States

- No documents: the empty state of the results.
- No suitable field (e.g. no date field for a time series): a message in place of the
  chart naming what is missing.
- Values that cannot be plotted (missing, null, wrong type) are skipped and counted in the
  bar above the chart.
- Reading: the usual running state with **Stop**; errors as in the Result view.

### Interaction

- Hover: crosshair and tooltip on lines and areas (X value and every series value), a
  tooltip per bar, point and cell.
- Time series, scatter and histogram: zoom by dragging a range on the X axis, **Reset
  zoom**.
- Legend for two or more series; clicking a legend entry hides or shows that series.
- Click a point (scatter, time series without grouping): opens the document in the
  Result view's document dialog (by `_id`, when the documents have one).

## Behaviour details

- **BSON types**: values are read from canonical EJSON: Int32, Int64 (Long), Double and
  Decimal128 are numbers (Long and Decimal128 beyond 2^53 lose precision only in the
  chart; tooltips show the exact value); Date is a time; ObjectId can be used as a time
  (its timestamp) for time series and heatmaps; strings that are ISO dates are not
  treated as dates (no guessing).
- Time buckets *Auto* pick the bucket so that there are 20–400 buckets. Buckets are
  computed in the chosen time zone (Local or UTC; Local by default).
- Top N and *Other*: N categories by value, the rest summed in *Other*; *Other* is always
  last and grey.
- Large data: at most 100,000 documents are read; only the fields used are requested
  (projection); points beyond 20,000 in a scatter or ungrouped time series are drawn with
  sampling (the tooltip says *sampled*).
- The data read follows the tab's time limit (`maxTimeMS`) and can be stopped.

### Colours and readability

- Categorical series use a fixed palette of 8 hues assigned in order (never cycled), with
  separate validated steps for the light and dark themes; scatter colour-by uses at most 3
  hues + *Other* (grey) so every pair stays distinguishable for colour-blind readers;
  more categories fold into *Other*.
- Heatmap: one hue from light to dark (sequential), never a rainbow.
- Text (axes, labels, legend, tooltip) uses the app's text colours, not the series
  colours. Grid and axes are recessive. One Y axis only.
- Two or more series have a legend; up to 4 series are also labelled at the end of their
  line. **Table** shows the plotted data for everyone who cannot read the chart.
- Colours, fonts and surfaces follow the app theme and accent and change with them.

## Translations

New `charts` namespace (view, settings, chart types, aggregates, buckets, states, export,
table), with Italian. Field names, values and MongoDB stage names are not translated.

## Safety

- Read only. Aggregation pipelines with `$out` or `$merge` are refused.
- Load: the number of documents read is capped (default 1,000, max 100,000) and only the
  fields used are projected; reads follow the time limit and can be stopped.

## Data and compatibility

- Chart settings are part of the tab state (persisted with the tabs); no new file.
- No minimum server version beyond the app's.

## Implementation notes

- Main process: a `charts:read` channel (`{ target, kind: 'find' | 'aggregate', filter |
  pipeline, projection of the used fields, sort, limit, collation, maxTimeMS }` → EJSON
  documents) with an operation id to cancel, in a `ChartDataService`; allowed in server
  mode with the same read access as `query:find` (policy).
- Renderer: `features/charts/` (view, settings, field discovery, data shaping per chart
  type as pure functions with unit tests, rendering).
- Rendering library: Apache ECharts (Apache-2.0), imported modularly (line, bar, scatter,
  heatmap, grid, tooltip, legend, dataZoom, visualMap; SVG renderer) and loaded lazily
  with the Chart view so the main bundle does not grow. Theme built from the CSS tokens.
- New dependency: `echarts`.

## Tests

Unit tests for data shaping (time buckets in Local/UTC, aggregates, top N + Other,
histogram bins, heatmap cells, single values, BSON number/date handling, skipped values),
field discovery, the settings reducer and persistence; service tests against
`mongodb-memory-server` (projection, sort, limit, aggregate with `$limit`, `$out` refused,
cancel). A rendering smoke test in the Electron driver.

## Alternatives considered

- **Server-side aggregation for every chart** (`$group`/`$bucketAuto` over the whole
  query): exact on large collections, but each chart type needs its own pipeline and the
  "max documents + sort" model the user asked for is simpler to reason about. Possible
  later as an "All documents (server-side)" option.
- **Own SVG charts**: no dependency, but zoom, tooltips, axes and sampling are a lot of
  code to get right. **Chart.js** has no heatmap without a plugin; **uPlot** is time-series
  only.

## Changelog

- 2026-12-17 — first version (@manuxio)
- 2026-12-17 — implemented. Details settled during implementation: the chart reads the
  documents of the last query or pipeline run (an empty state before the first run); the
  first read of a query reads every field of up to 1,000 documents to discover the fields,
  later reads project only the fields used (plus `_id`); for a find, the query's projection
  is replaced by those fields, its skip is kept and its limit caps the chart's; `charts:read`
  has a companion `charts:cancel`. ECharts draws with the canvas renderer on screen (20,000
  points stay fluid) and the SVG renderer for the SVG export. Zoom: drag a range on the plot
  or on the slider below it. Clicking a point opens the document read-only (read again by
  `_id` in query tabs) rather than the Result view's editor. Weeks start on Monday; *Latest*
  is the first document in the order read; picking a value field turns *Count* into *Sum*.
  The Table shows the first 2,000 rows (the CSV has them all). The view takes a
  `refreshSignal` for auto-refresh (features/auto-refresh.md).
- 2026-12-17 — wired to auto-refresh: the chart bar carries the tab's *Auto-refresh*
  button after *Refresh* (the same setting as the Result view), and each silent run
  re-reads the chart's data.
