---
title: Profiler and slow queries
slug: profiler
status: implemented
area: server-status
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Profiler and slow queries

## Summary

A *Profiler* tab per database turns the MongoDB profiler on or off (level and slow
threshold) and lists the slow operations recorded in `system.profile`, with details, the
plan, documents examined and an index suggestion for collection scans (PROJECT.md §19).

## Problem

Finding the slow queries of an application means running `db.setProfilingLevel()` and
reading `system.profile` by hand, then guessing which index would help.

## User experience

### Opening
- Tree: right-click a database › *Profiler and slow queries*.
- Command palette: *Profiler and slow queries: <database>* (database of the active tab).
- One tab per database; title `Profiler: <database>`, breadcrumb
  `Connection › database › Profiler and slow queries`. Restored with the session.
- Toolbar: *Refresh* (also F5), *Server status* (opens the connection's server status tab),
  read-only lock.

### Profiling
- *Level*: *Off* (0), *Slow operations* (1), *All operations* (2); *Slow threshold (ms)*;
  *Apply*. A hint explains the chosen level; level 2 shows a load warning.
- *Apply* asks for confirmation (level, threshold, and that slowms is server-wide); on
  connections with *Typed confirmation* the database name must be typed. Disabled while the
  tab is locked or nothing changed or the threshold is not a whole number (0 – 86 400 000).
- On a mongos only level 0 is accepted: levels 1 and 2 cannot be applied and a note says to
  change them on each shard. A profiling filter set on the server is mentioned.

### Slow queries
- Read from `<database>.system.profile`: time, operation, namespace, duration, plan
  (`COLLSCAN` red badge), documents examined, keys examined, returned.
- Filters: collection, minimum duration (ms), operation (`query`, `getmore`, `insert`,
  `update`, `remove`, `command`), sort (*Slowest first* / *Newest first*), entries to read
  (50, 100, 500, 1000). Changes reload after a short pause.
- *Details* (*Details and index* on a COLLSCAN): duration, plan, counters, client · app ·
  user, the command in shell syntax, an index suggestion for collection scans
  (features/index-suggestions.md), *Open in a query tab* (filter and sort of the operation in
  the query fields of the collection), and the whole profile document as a tree.

### While profiling is off
- The slow query list says that profiling is off and how to turn it on.
- Above it, *Slow operations running now*: the operations of this database running longer
  than slowms (rounded up to whole seconds, at least 1 s), from `$currentOp`, refreshed every
  5 s, with the same filters, details and *Kill* as the server status tab.

### States
Missing privileges (`Unauthorized`) show *Not allowed with this user* (mockup 14) with the
server message; deployments that refuse the `profile` command (shared cloud tiers, some
proxies) show *Not available on this deployment*. Errors reading `system.profile` are shown
in the list only, so the level can still be read.

## Behaviour details

- Status = `{ profile: -1 }` on the database: level, slowms, sampleRate, filter.
- Change = `{ profile: <level>, slowms: <ms> }`; the answer is the new status.
- A missing `system.profile` collection is an empty list, not an error.
- Profile documents keep their BSON types (read without promoting values).

## Translations

In the `serverStatus` namespace, `profiler.*` and `slow.*` keys (English and Italian).
`op` values, plan stages and `system.profile` stay as MongoDB names.

## Safety

- Changing the level is a write: confirmation, unlocked tab, typed database name on
  protected connections (checked again in main). Server mode: `profiler:status` and
  `profiler:slowQueries` need read access, `profiler:setLevel` read and write access.
- Level 2 adds load: warning in the form. Reading the profile is bounded (at most 1000
  entries, sorted by the server).

## Data and compatibility

- Commands and profile documents are canonical EJSON. No settings or files.
- MongoDB 4.0+; the filter flag needs 4.4.2+.

## Implementation notes

- Main: `src/main/services/server-status/profiler-service.ts`, channels `profiler:*`.
- Renderer: `src/renderer/src/features/server-status/profiler/`; tab kind `profiler`.

## Tests

- Service against mongodb-memory-server: default status, level 2 with slowms records a
  COLLSCAN entry with its command, sorting, filters, limit, typed confirmation, validation;
  level restored to 0.
- Pure helpers (slowms parsing, request building, query text) unit-tested.

## Changelog

- 2026-12-16 — first version (@manuxio)
