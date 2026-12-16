---
title: Server status and current operations
slug: server-status
status: implemented
area: server-status
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Server status and current operations

## Summary

A *Server status* tab per connection shows the health of the server at a glance: header
(version, deployment, storage engine, uptime, health), indicators, an operations per second
chart, the replica set members and the operations running now, with *Kill* after
confirmation (PROJECT.md §12, mockup `06-server-status.png`).

## Problem

To see whether a server is busy, lagging or stuck on a slow query, users today type
`db.serverStatus()`, `rs.status()` and `db.currentOp()` in a shell and read raw documents.
Killing a runaway query means copying its op id into `db.killOp()` by hand.

## User experience

### Opening
- Tree: the *Server status* node, first child of a connected connection (double-click or
  Enter), or right-click the connection or the node › *Server status*.
- Command palette: *Server status: <connection>* for every connected connection.
- One tab per connection: opening it again activates it. Title `Server status: <connection>`;
  breadcrumb `Connection › admin › Server status`; environment label, warning bar and tab
  colour as for the other tabs. The tab is restored with the session (no state is kept:
  it loads fresh data) and can be dragged to another window.

### Toolbar
- *Refresh* (also F5 with the focus in the tab), *Raw serverStatus* (the whole output in the
  results tree view, in a dialog).
- "Updated N s ago", the auto-refresh interval (*Refresh every 5 s / 15 s / 30 s*), *Pause* /
  *Resume*, and the read-only lock (same rules as a query tab).

### Header and indicators
- `Name [Healthy] MongoDB 8.0.4 · replica set rs0 · wiredTiger · up 41 d 6 h 2 min · host:port`.
- Health: *Critical* when a replica set member (not an arbiter) is down; *Warning* when a
  secondary lags 10 s or more, fewer than 5 % of the connections are still available, or
  more than 20 % of the WiredTiger cache is dirty; *Healthy* otherwise.
- Cards: *Connections* (current, available, active), *Operations per second* (total of the
  last interval, peak of the last 15 minutes), *Memory (resident)* with the WiredTiger cache
  meter (used of maximum), *Network in / out* per second.

### Operations per second chart
- One line per type (query, insert, update, delete, getmore, command) over the last 15
  minutes, computed from the `opcounters` deltas between two samples (so it starts with the
  second refresh). A server restart (smaller uptime) is skipped, not drawn as a drop.
- Legend above the chart; hovering shows a crosshair and the value of every type at that
  time. The y axis rounds up to 1, 2 or 5 × a power of ten.
- Samples are kept in memory while the tab is open (also while another tab is shown);
  refreshes run only while the tab is visible.

### Replica set members
Shown for replica sets: member (host, *this server* marked), state badge (PRIMARY green,
SECONDARY blue or amber when lagging, ARBITER grey, down red), lag behind the primary in
seconds, ping in ms. Without the privilege for `replSetGetStatus` the panel says so.

### Current operations
- Columns: op id, type, namespace, running time, plan (`COLLSCAN` badge in red), client · app ·
  user, actions.
- Filters: minimum running time (any, slower than 1 / 5 / 30 s), type, database or namespace
  (`shop` = every collection of `shop`; `shop.orders` = that collection only), free text
  (op id, client, app, user, plan, description), *Include idle and system* (idle connections
  and internal threads, hidden by default). The `$currentOp` of Mongrove itself is never
  listed.
- *Details*: the whole `$currentOp` document in the tree view; for a COLLSCAN, an index
  suggestion (features/index-suggestions.md).
- *Kill*: confirmation dialog with the op id, type and namespace; on connections with
  *Typed confirmation* the op id must be typed. Disabled while the tab is locked (tooltip).
- When the MongoDB user may only see their own operations (no `inprog` privilege) a note
  says so.

### States (mockup 14)
- Loading: spinner. Missing privileges: lock icon, *Not allowed with this user*, the server
  message, *Retry* and *Copy error*. Unsupported deployment: *Not available on this
  deployment*. A failed refresh keeps the last data and shows a warning line.

## Behaviour details

- Overview = `serverStatus` + `hello` (+ `replSetGetStatus` when the server is in a replica
  set). Deployment: `sharded` when talking to a mongos, `replicaSet` with a set name,
  otherwise `standalone`.
- Counters are cumulative; rates are `(b − a) / seconds`, never negative.
- Refreshes never overlap: a tick that comes while one runs is skipped.
- `killOp` takes the op id exactly as `$currentOp` returned it (Int32, Long or the
  `shard:id` string of a mongos), carried as canonical EJSON.

## Translations

Namespace `serverStatus` (`serverStatus.json`, English and Italian). Not translated: MongoDB
names (operation types, member states `PRIMARY`…, plan stages `COLLSCAN`…, `serverStatus`,
`inprog`), shown as the server returns them.

## Safety

- Read-only except *Kill*, which asks for confirmation, needs the tab unlocked and, on
  protected connections, the typed op id (checked again in main).
- Server mode: viewing (`serverStatus:overview`, `raw`, `currentOp`) needs read access to the
  connection; `serverStatus:killOp` needs read and write access.
- Load: one `serverStatus`, `hello`, `replSetGetStatus` and `$currentOp` per refresh, at most
  every 5 s, only while the tab is visible.

## Data and compatibility

- Metrics are plain numbers (display only); op ids, commands and raw documents are canonical
  EJSON. In the raw serverStatus, keys that look like EJSON type wrappers (e.g. `$date`
  under `metrics.operatorCounters`) are shown with a full-width dollar so they are not
  mistaken for typed values.
- No settings, no files. MongoDB 3.6+ (`$currentOp`).

## Implementation notes

- Main: `src/main/services/server-status/server-status-service.ts` (overview, raw,
  currentOp, killOp), IPC `src/main/ipc/server-status.ts`, channels `serverStatus:*`.
- Renderer: `src/renderer/src/features/server-status/` (tab view, cards, SVG chart, replica
  set, current operations, store for samples and filters); tab kind `serverStatus` and tree
  node `serverStatus`.

## Tests

- Service against mongodb-memory-server: overview parsing, opcounters growing, raw output,
  a `$where: sleep()` find listed by `currentOp` and killed (wrong typed confirmation
  refused first).
- IPC validation, server-mode policy (read / write).
- Renderer: rates, window, restarts, health, filters (unit tests).

## Alternatives considered

- A chart library: not needed for six lines; plain SVG keeps the bundle small.
- Polling in main and pushing events: the renderer polls only while the tab is visible,
  which is simpler and stops by itself.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — the "Not allowed with this user" panel also covers authorization errors mapped to `errors:query.notAuthorized` (features/error-states.md) (@mongrove-maintainers)
