---
title: Several server replicas with a shared state database
slug: server-replicas
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Several server replicas with a shared state database

## Summary

Server mode (`server-mode.md`) can run with two or more replicas behind one ingress. With
`MONGROVE_STATE_MONGODB_URI` set, every replica keeps its state in one shared MongoDB
database instead of its data folder; browsers stick to one replica, and a browser tab that
lands on another replica (the first one restarted or went away) carries on there.

## Problem

Until now the server kept sessions in memory and its stores (`access.json`,
`connections.json`, local accounts, MCP credentials, per-user data under `users/`) in its
data folder. A second replica had its own sessions and its own copy of everything: a user
signed in on one replica was unknown to the other, an admin change on one was not seen by
the other, and two pods could not share the volume safely. The manifests had to stay at
`replicas: 1` with the `Recreate` strategy, so every upgrade or node drain meant downtime.

## User experience

Nothing changes for users while their replica is up. When it goes away (rolling update,
node drain, crash):

- the browser's WebSocket drops and the tab shows "Reconnecting…" as today;
- the ingress sends the tab to another replica, where the session is valid (no new
  sign-in);
- the tab reloads its user, connection list and statuses; the connections it had open are
  opened again on the new replica (lazily, when the tab asks for the statuses), so the
  explorer and the query tabs keep working;
- what was running on the old replica is lost: queries in progress fail with the usual
  connection error, SmartShell sessions end, import / export jobs and their files are gone,
  GridFS links stop working (the tab asks for new ones when used again).

Admins see changes made on another replica (connections, users, groups, assignments, MCP
switch and credentials, local accounts) within the change-detection delay; affected users'
tabs get the same live events as for a change made on their own replica.

## Behaviour details

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MONGROVE_STATE_MONGODB_URI` | — | Connection string of the state database (a Secret). Unset: the data folder, exactly as before. |
| `MONGROVE_STATE_MONGODB_URI_FILE` | — | Alternative: a file holding it (a mounted Secret). Not both. |
| `MONGROVE_STATE_DATABASE` | `mongrove_state` | Database name (1 to 63 letters, digits, `_`, `-`). |
| `MONGROVE_STATE_POLL_MS` | `2000` | Change-detection interval without a replica set (100 to 60000). |

Every replica must use the same `MONGROVE_SECRET_KEY`. The URI is never logged; the start
log names the database, the replica id and the change-detection mode.

### What moves to the state database

| Data | Collection | Notes |
|---|---|---|
| Sessions | `sessions` | Keyed by the SHA-256 of the session id (the cookie value is never stored); TTL index on `expiresAt`; the OIDC ID token encrypted with the server key; the connections the session had open. |
| `access.json`, `connections.json`, `secrets.json`, `known-hosts.json` (trusted SSH host keys), `mcp.json`, `mcp-credentials.json`, `local-users.json` | `documents` | One record per file, `_id` = the file name, the value as JSON text, a revision and the database server's time of the last write. Secrets, TOTP secrets and uploads stay encrypted with the server key. |
| Per-user data (`users/<sha256(sub)>/settings.json`, `session.json`, `history.json`, `saved-queries.json`) | `documents` | `_id` = `users/<hash>/<file>`. |
| Uploaded TLS / SSH files | `uploads` | The encrypted payload, unchanged. |
| Sign-in attempts per client address, lockouts of unknown usernames | `rate_limits` | Atomic updates; TTL index. |
| The first administrator's setup code, the migration marker | `meta` | The code encrypted with the server key; one code for every replica. |
| Cross-replica locks | `locks` | Leases of 30 seconds. |
| MCP write confirmations shown on another replica | `mcp_confirmations` | One record per request, removed 10 minutes after its last change; the request text is removed as soon as it is settled. See "MCP write confirmations". |
| Which replica holds browser tabs of which user | `tab_presence` | One record per replica and user: when a tab was last active. Expires 30 seconds after the replica stops refreshing it. |

Stays in each replica: the open MongoDB clients and cursors, running operations,
SmartShell workers, import / export jobs and their files, GridFS links, pending sign-in
steps of local accounts, OIDC sign-in state, pending MCP consents, the MCP activity log
(`/data/mcp-activity.jsonl` of each replica), and the queue and deadline of MCP write
confirmations (on the replica serving the tool call).

### Consistency

- **Reads** are served from memory, as before.
- **Change detection:** with a replica set (or a sharded cluster) each replica watches the
  `documents` collection with a change stream; on a standalone server it polls the records
  written since the last round (by `updatedAt`, stamped with the database server's clock)
  every `MONGROVE_STATE_POLL_MS`. A replica that sees a newer revision of a document it has
  loaded reloads it and emits the same events as for a local change (connection list,
  access changes with live revocation, settings, MCP lists).
- **Writes** are revision-checked: a replica only overwrites the version it last read or
  wrote. The access store, local accounts, MCP credentials and the MCP switch make every
  change under a cross-replica lock after taking the latest version, so concurrent changes
  on two replicas are all kept (e.g. two sign-ins at the same time both record their
  user; lockout counters and the TOTP replay protection hold across replicas). The other
  documents (connections, secrets, settings, saved queries) refuse a write over a version
  they have not seen with `errors:state.conflict` ("changed at the same time on another
  server instance, try again"); the replica reloads the document, so trying again works.
  The window layout (`session.json`) and the query history are written in the background
  by the replica holding the tab: last writer wins.
- **Hot paths read through:** the MCP endpoint and the OAuth routes check the credentials'
  revision before each request, so a token, client or authorization code created on
  another replica works at once (MCP clients carry no affinity cookie). An unknown session
  id is looked up in the database.
- **Sessions:** each replica caches the sessions it has seen and checks them against the
  database every `MONGROVE_STATE_POLL_MS`: a sign-out, a password change or an admin's
  "end sessions" on one replica closes the sockets on the others within that delay.
  Activity is written at most once a minute per session.

### Sticky sessions and failover

- The ingress must pin each browser to one replica (cookie affinity). The WebSocket, the
  import / export transfers (uploaded files live on the replica's `/data`) and the GridFS
  links stay on that replica. `deploy/k8s/replicas/` sets this up for ingress-nginx
  (`nginx.ingress.kubernetes.io/affinity: cookie`) and Traefik (Service annotations
  `traefik.ingress.kubernetes.io/service.sticky.cookie`).
- When the pinned replica is gone, the controller sends the browser elsewhere (and moves
  the cookie). The session is valid there; the tab reloads its state and the connections
  it had open are reopened. Transfers in progress fail and must be started again.
- MCP clients need no affinity: the endpoint is stateless and credentials are shared.

### MCP write confirmations

MCP clients carry no affinity cookie, so the replica serving a write that needs a
confirmation (the *origin*) may not hold the user's browser tabs. The confirmation still
reaches the user's most recently active tab, on any replica:

- **Presence.** Every replica publishes, per user with open tabs there, when one of those
  tabs was last active (`tab_presence`). It is written as soon as a tab opens or closes,
  checked for new activity every 2 seconds, refreshed every 10 seconds while unchanged, and
  removed when the user's last tab there closes or the replica shuts down. A replica that
  dies stops refreshing it: it is ignored after 30 seconds.
- **Choosing the tab.** The origin compares its own most recent tab of the user with the
  most recent presence on the other replicas and shows the request on the more recent one.
  No tab anywhere: denied at once, as with one replica.
- **Relay.** A request for another replica is written to `mcp_confirmations` (state
  `shown`); that replica (the *target*) shows it on the user's most recent tab there. The
  answer travels back the same way (`answered`); the origin settles the call and marks the
  record `closed`, removing the request text; the target then closes the dialog on the
  user's tabs. Only the user the request was sent to can answer, from the tab's replica.
- **A user with several tabs.** When the tab showing a request closes, the request moves to
  the user's next most recent tab: first on the same replica, otherwise the target hands it
  back (`returned`) and the origin chooses again among the other replicas. A replica that
  handed a request back is chosen again for it only after new activity there (for example a
  new tab). With no tab left anywhere, the request is denied (`noSession`).
- **Deadline.** The origin keeps the queue and the 60 seconds; the countdown shown in the
  tab uses the origin's clock. If the target replica dies, the request times out on the
  origin. If the origin dies, the call is lost with it and the dialog closes when the record
  expires or the tab reloads.
- Changes travel by change stream (milliseconds) or, on a standalone state database, by
  polling every `MONGROVE_STATE_POLL_MS`: each hop can take up to that delay.
- Without the state database (one replica) nothing of this runs: confirmations go to the
  replica's own tabs only, as before.

### Migration

At start, a replica with an empty state database copies the data folder into it: the six
top-level files, every `users/<hash>/*.json` and every upload. It runs once, under a lock
(replicas starting together wait for it), records a marker in `meta` and logs how many
documents and files it copied. Invalid JSON files are skipped with a log line. Files are
never changed or deleted. A database that already has data is left alone (marker
`skipped`). Sessions are not migrated (they were in memory): users sign in again once.

### Readiness

`/readyz` also pings the state database (2 second timeout): a replica that cannot reach it
leaves the Service until it can. At start, a replica that cannot reach it exits (Kubernetes
restarts it).

### Limits

- The MCP activity log is per replica.
- "Most recently active" across replicas compares the replicas' clocks, and activity is
  published at most every 2 seconds: with several tabs active at about the same time, the
  request may go to either.
- Changes reach other replicas after the change-detection delay (milliseconds with a
  change stream, up to `MONGROVE_STATE_POLL_MS` otherwise).

## Translations

- `errors:state.conflict` (en, it).

## Safety

- No new destructive operation. Secrets stay encrypted with `MONGROVE_SECRET_KEY` in the
  database exactly as on disk; session ids are stored as hashes; the URI is a Secret and is
  never logged or shown in configuration errors.
- The example state database in `deploy/k8s/replicas/` only accepts connections from
  Mongrove's pods (NetworkPolicy) and requires a password.

## Data and compatibility

- Without `MONGROVE_STATE_MONGODB_URI` nothing changes (same files, same formats).
- The state database needs MongoDB 5.0 or later (pipeline updates with `$$NOW`); change
  streams need a replica set or a sharded cluster, otherwise polling is used.
- Going back to one replica without the variable uses the data folder again, as it was
  before the migration (changes made in the database are not copied back).

## Implementation notes

- `src/server/state/`: `DocumentBackend` with `FileDocumentBackend` (the data folder,
  `JsonStore`) and `MongoDocumentBackend`; `MongoState` (client, indexes, locks, change
  stream / polling, ping); the MongoDB implementations of the session backend, the attempt
  limiter and lockouts, the setup code and the upload blobs; `migrate.ts`; `server-state.ts`
  chooses the implementation from the configuration.
- The desktop services (`ConnectionStore`, `SecretStore`, `SettingsService`,
  `HistoryService`, `LibraryService`, `SessionService`) accept a `DocumentStore` instead of
  a folder (`src/main/storage/json-store.ts`); `ConnectionStore`, `SecretStore` and
  `SettingsService` gained `reload()`.
- `SessionStore` takes an optional `SessionBackend`; its methods that may reach the
  database are now asynchronous.
- `app.ts` routes the remote-change notifications to the stores' reloads.
- No new dependency (the `mongodb` driver).

## Tests

- Contract tests run against both implementations: document backends, session store,
  attempt limiter, lockouts, setup code, upload blobs, and the access, local-account and MCP
  credential stores over each document backend (mongodb-memory-server).
- Cross-replica tests with two connections to one database: stale detection and
  notifications, revision conflicts, last-writer-wins documents, locks, concurrent access
  changes, lockouts, an authorization code exchanged on another replica, shared setup
  code and attempt counters; change streams on a one-member replica set.
- MCP write confirmations (`src/server/mcp/confirm-relay.test.ts` over change streams and
  polling, `src/server/mcp/confirm-replicas.test.ts` with two server instances): a write
  served by A shown on B's tab and the answer returned; denial, timeout on the origin,
  answers from another user refused, request text removed once closed; a user with two tabs
  on two replicas (the most recent one asked, the request moving to the other when the shown
  tab closes, both directions), two tabs on the target replica, the last tab closing
  everywhere; presence published, refreshed after new activity and removed.
- Migration: copied once with two replicas starting together, idempotent, skipped on a
  non-empty database.
- Two server instances sharing a state database: a sign-in on A is valid on B (session and
  WebSocket upgrade), admin changes on A reach B's tabs live (connection list, revocation),
  concurrent changes on both are kept, a tab reconnecting to B finds its connections open,
  a sign-out on A closes B's sockets, settings changed on A reach the tab on B, `/readyz`
  fails without the state database.

## Alternatives considered

- **Redis** for sessions and pub/sub: one more service to run and secure; MongoDB is
  already there for Mongrove's users and gives TTL indexes, atomic updates and change
  streams.
- **Short-TTL read-through caches everywhere:** the stores are read synchronously on every
  request (access checks); notifications plus revision checks keep them fresh without a
  database round trip per read.
- **One record per user / per assignment:** a finer data model, but every store and its
  tests would change; one record per file keeps the formats, the migration trivial and
  the file mode unchanged.
- **Moving import / export files to shared storage:** they can be large; pinning the
  browser with the affinity cookie is enough.

## Changelog

- 2026-12-17 — first version: shared state database, change streams or polling, revision
  checks and locks, sticky sessions, reopening connections after failover, migration,
  `deploy/k8s/replicas/` (@manuxio)
- 2026-12-17 — trusted SSH host keys (`known-hosts.json`, features/ssh-host-keys.md) are a
  shared document too: migrated, reloaded when another replica changes them (@manuxio)
- 2026-12-17 — the example state database runs with a read-only root filesystem and an
  explicit container securityContext; the deployment patch repeats the base's securityContext
  (@manuxio)
- 2026-12-20 — MCP write confirmations reach the user's most recent tab on any replica
  (`tab_presence`, `mcp_confirmations`); a closed tab moves the request to the user's other
  tab, on any replica (@manuxio)
- 2026-12-19 — the example state database reads its root credentials from a mounted secret file instead of the environment (@manuxio)
