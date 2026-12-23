---
title: Large results loaded in groups, with a question before downloading more
slug: progressive-results
status: implemented
area: results
authors: ["@manuxio"]
created: 2026-12-23
since:
issue:
pr:
superseded_by:
---

# Large results loaded in groups, with a question before downloading more

## Summary

The documents of a page appear while they arrive. When a page exceeds a size chosen by the
user, loading stops and Mongrove asks whether to download more.

## Problem

A page was read, sent and shown as one block. With 200 documents of 100 KB the user waited
for everything before seeing anything; in server mode the result could exceed the largest
response and fail, although fewer documents worked. Nobody was told how much data a large
page downloads.

## User experience

- The first documents appear as soon as they arrive. A bar above them shows the progress:
  *"Loading… 84 documents (6.3 MB)"* with **Stop**.
- When the page exceeds the chosen size, loading stops. The loaded documents can be used, and
  the bar asks: *"210 documents loaded (15.9 MB). **Download more data (max 16 MB)?**"* with
  **Download** and **Stop here**.
- **Download** reads at most the same amount again, then asks again if the page still has
  documents. **Stop here** hides the bar and keeps the loaded documents.
- After **Stop** the bar asks the same question, so loading can go on later.
- The size is in *Settings › Queries and results › Ask before downloading more than*: 16 MB
  (default), 32, 64, 128 or 256 MB.
- It works in the query and aggregation tabs, in the desktop app and in server mode. In an
  aggregation tab the bar adds that the pipeline runs again to go on.

## Behaviour details

- The size is that of the documents in MongoDB (BSON), so "max 16 MB" is always true: a
  MongoDB document is at most 16 MB. The data on the network may be larger or smaller: it
  travels as Extended JSON, compressed in server mode.
- The limit applies to one page of results. The next page starts from zero.
- **Download** is a new read that skips the loaded documents, as changing page does. If the
  data changed meanwhile, a document may be repeated or missing.
- *Next page* on a partial page skips the documents not loaded. As it is not known whether a
  next page exists, it may be empty.
- *Refresh*, auto-refresh and the reload after a write read the page again up to the size
  already agreed to for it, and replace it only at the end.
- The selection, the expanded rows and pending inline changes are kept while documents are
  added.
- If a group fails, the error replaces the page.
- *Export… › this page* exports the loaded documents.
- A group ends at 4 MiB or after 500 ms. A read that nobody continues is closed after
  60 seconds.

## Translations

`results:partial.*`, `aggregation:result.runsAgain`, `settings:query.downloadStep.*`.

## Safety

Reads only. It lowers the load: data beyond the chosen size is read only on request, *Stop*
also ends a read between two groups, and the server holds one group per read instead of the
whole page. In server mode every group needs read access to the connection, so revoking
access stops the read.

## Data and compatibility

- BSON types are preserved: groups are canonical EJSON like any other result.
- New setting `query.downloadStepMb` (16, 32, 64, 128 or 256; default 16). Older settings
  files get the default.

## Implementation notes

- `src/main/services/query/page-reader.ts`: `PageReader` reads groups from a cursor,
  `OpenReads` keeps the cursors waiting for their next group.
- `query:find` and `aggregation:aggregate` accept `maxBytes` and `offset`; `query:findNext` and
  `aggregation:aggregateNext` return the next group.
- `src/renderer/src/features/results/read-page.ts` pulls the groups for both tabs;
  `PartialResultBar.tsx` is the bar.

## Tests

- Unit: groups, size limit, a first document over the limit, abandoned reads, budget of a
  refresh, superseded reads.
- Against `mongodb-memory-server`: a page read in two parts has no gaps or repeats; cancel
  between two groups; the same for a pipeline.
- Server mode: a page over the largest response loads in groups through the WebSocket.

## Alternatives considered

- **Splitting the finished response into chunks**: both sides would still hold the whole
  page.
- **Pushing groups as events**: needs flow control for slow browsers; pulling gives it for
  free.
- **Estimating the remaining size**: MongoDB does not know it in advance, so the bar states
  a maximum instead.
- **Keeping the cursor open while the user decides**: holds resources on the database for an
  unknown time.

## Changelog

- 2026-12-23 — first version (@manuxio)
