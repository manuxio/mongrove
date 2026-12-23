---
title: Error and waiting states
slug: error-states
status: implemented
area: other
authors: ["@mongrove-maintainers"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Error and waiting states

## Summary

Four states from mockup 14 that replace raw errors and blank panels: **connection lost**
(with *Reconnect now*), **not allowed with this user** (missing privileges, explained),
**running query** (elapsed time and *Stop query*) and **no documents match** with a hint
about misspelled field names (PROJECT.md, Phase 6 and §18).

## Problem

- When a server stopped answering, a query failed after the server selection timeout with a
  driver message (`Server selection timed out after 10000 ms`), and nothing in the tree or
  the tabs said that the connection was gone or how to get it back.
- A user without the privilege for an operation saw `not authorized on sales to execute
  command { find: … }` as a generic "The server returned an error".
- The running state restarted its elapsed time at 0 every time the user switched tabs.
- A filter with `customerID` instead of `customerId` returned nothing, with only a generic
  reminder that field names are case-sensitive.

## User experience

### Connection lost

- While no server of an open connection answers, its dot in the tree turns amber (state
  *Connection lost, trying again*) and every tab of that connection shows a line above its
  content: *"Billing stopped answering 20 sec ago. Trying again in the background; your tabs
  are kept."* with **Reconnect now**. The same line appears for a connection that failed
  (SSH tunnel closed), saying it is no longer connected.
- An operation that fails because the server could not be reached (query, count, explain,
  aggregation) shows the **Connection lost** panel instead of an error: since when the
  server stopped answering, that the query and the open tabs are kept, **Reconnect now** and
  **Details** (the driver message, hidden until asked). Once the connection answers again
  the panel offers **Run again** instead.
- When the server answers again the amber dot and the line disappear by themselves; nothing
  is closed, the fields and results stay where they were.

### Not allowed with this user

- An operation refused for missing privileges (server code 13, `Unauthorized`) in the query,
  count, explain and aggregation views shows the **Not allowed with this user** panel (lock
  icon): *"You are signed in as `monitoring`, which is not allowed to run `find` on
  `sales`. Ask an administrator, or connect with another user."* A connection without
  authentication gets a sentence saying that the server needs a user.
- Actions: **Edit connection** (who can manage connections; opens the connection
  manager), **Copy error**; the server message stays visible below as *Server message*.
- Other sections that show errors inline (indexes, GridFS, database management, users and
  roles, server status) show the translated *"The user of this connection is not allowed to
  do this."* with the server message under it. Users and roles and server status keep their
  own "Not allowed with this user" panels (features/users-and-roles.md,
  features/server-status.md); server status now also uses it for authorization errors that
  reach it through other paths.

### Running query

- Spinner, *"Running query…"*, the elapsed time (tenths of a second) counted from when the
  operation started — switching tabs and back no longer restarts it — and **Stop query**,
  which aborts the request and kills the operation on the server (existing mechanism,
  features/connections-and-querying.md). Explain shows the same state.

### No documents match

- When a find returns no documents on its first page and its Query field uses field names
  that do not appear in the sampled documents of the collection, the panel says so: *"Check
  the field names: `customerID` does not appear in a sample of 500 documents — did you mean
  `customerId`?"*. Up to three fields are named; a field without a close match is named
  without a suggestion.
- **Use customerId** puts the corrected filter in the Query field and runs the query again
  (the other fields of the query that returned nothing are kept); **Clear query** empties the
  Query field and runs. Nothing is changed until the user presses one of them.
- Without such fields (or before the sample is loaded) the panel shows the general message
  with the duration as before.

### Write errors

- A write refused for a **duplicate key** (E11000) says which unique index and which value:
  under *"A document with the same key already exists."* comes *"Unique index `email_1`:
  another document already has `{ email: "a@example.com" }`."*. The value is printed in
  shell syntax with its BSON types (`ObjectId("…")`, `ISODate("…")`, `NumberLong("…")`).
- A write refused by the collection's **validation rules** (code 121) lists the rules that
  failed, one per line: the property path (`address.zip`, `tags.2`, *(document)* for the
  document itself), the operator (`minimum`, `bsonType`, `required`, `$gt`…), the server's
  reason, the missing or not-allowed properties and the value that failed. Up to 20 rules
  are listed, then *"N more rules"*. **Full details** (collapsed) shows the whole `errInfo`
  of the server in shell syntax; it is selectable, so it can be copied.
- Shown wherever writes report errors: the Add / Edit document dialog (footer), inline
  edits after *Commit* (tooltip of the failed row), the paste summary, bulk changes (the
  error of the run over the preview, and each failed batch), the import errors of the Jobs
  popover, and the error panel of aggregation runs (`$out` / `$merge`).
- Operator names and reasons are the server's own words (not translated), like server
  messages.

## Behaviour details

- **Lost detection (main)**: the `ConnectionManager` listens to the driver's
  `topologyDescriptionChanged` events. When the topology has no known server any more
  (heartbeats failed, or an operation hit a network error), the status gets
  `lostSince` (ISO time); when a server is known again it is removed. The state stays
  `connected`: tabs are not closed and the same client recovers by itself.
- **Reconnect now** (`connections:reconnect`): on a lost connection, a `ping` through its
  client (which wakes the driver's monitors at once instead of waiting for the next
  heartbeat, at most the server selection timeout); `lostSince` is removed when it
  succeeds. On a failed or closed connection it opens the connection again, like
  *Connect*: its tabs stay open, and a connection reopened from this window offers its
  remembered tabs according to *When reconnecting, reopen the last tabs*
  (`reconnect.restoreTabs`). A lost connection that answers is not "opened again", so no
  restore offer appears.
- **Errors**: every service that goes through `toQueryError` maps
  - code 13 / `Unauthorized` → `errors:query.notAuthorized` (server message kept);
  - `MongoNetworkError` (and its timeout and pool-cleared subclasses),
    `MongoServerSelectionError`, `MongoTopologyClosedError`, `MongoServerClosedError`,
    `MongoNotConnectedError` → `errors:query.connectionLost` (driver message kept, with
    connection strings scrubbed).
- **Command and database** of a privilege error are read from the server message
  (`not authorized on <db> to execute command { <command>: … }`,
  `Command <command> requires authentication`); when the message has another form the
  sentence leaves them out. The user name comes from the connection's authentication
  settings.
- **Elapsed times** ("20 sec", "3 min", "2 hr") use `Intl.NumberFormat` with units.
- **Field-name hint**: the sample is the one of field autocompletion (`schema:sample`,
  features/field-autocompletion.md), loaded when an empty result needs it and the collection
  has no cached sample. Same rules as the unknown-field warnings: array indexes and
  positional operators are ignored, keys inside `$and` / `$or` / `$elemMatch` are checked at
  their level, nothing is reported for an empty or truncated sample; the suggestion is the
  same name ignoring case, else the closest by edit distance at the same level.
- **Write error details (main)**: `writeErrorDetails` reads the index name (from the server
  message), `keyPattern` and `keyValue` of an E11000 error, or `errInfo` of a code-121 error,
  from a `MongoServerError`, a `MongoBulkWriteError` (its first write error) or one write
  error, and sends them as canonical EJSON in `details`. The driver keeps only `code`,
  `errmsg` and `op` of the documents refused by `insertMany` / `bulkWrite`, so for those
  `DuplicateKeyResolver` reads the collection's index key patterns once (on the first error
  that needs them) and takes the duplicated value from the refused document itself (a
  missing field is `null`; a value inside an array is not guessed). Every path that goes
  through `toQueryError` keeps the details too.
- **Over IPC**: `IpcError.details` (and `IpcRequestError.details`), `ReplaceResult.errorDetails`,
  `PasteFailure.errorDetails`, `BulkBatchError.details`, `JobDocumentError.details`. The
  server-mode WebSocket sends the same `IpcResult` envelope, so the details reach the
  browser unchanged.
- Not shown: the number of documents scanned while a query runs and the missing-index
  note of the mockup (they need polling `$currentOp`); the *Explain* button of the running
  state (an explain of a slow query is as slow as the query); "trying again in N s
  (attempt 3 of 10)" (the driver retries without a fixed number of attempts).

## Translations

`errors:writeDetails.*` (duplicate key with and without value, rules title, *(document)*,
missing, not allowed, value, more rules with an ICU plural, Full details); lists of
property names use `Intl.ListFormat`.

New namespace `states` (`src/shared/locales/{en,it}/states.json`): connection lost (title,
messages, banner, Reconnect now, Reconnecting…, Run again, Details), not allowed (title,
sentences with and without user / command / database, Edit connection, Copy error, Server
message), no results (field hint and unknown field with ICU plurals, Use …, Clear query).
`errors:query.notAuthorized`, `errors:query.connectionLost`, `explorer:state.lost`.
Field, command, database and user names are shown as they are (code style), never
translated.

## Safety

- Write error details are what the server returned for the user's own write: the
  duplicated value and the failing value of the refused document. Nothing else is read,
  except the collection's index list when a bulk insert hits a duplicate key.

- Nothing writes data. *Use …* and *Clear query* only change the Query field and run a
  read-only find. *Reconnect now* runs `ping` or opens the connection.
- The field-name hint reads at most the usual autocompletion sample (500 documents, 5 s
  time limit), once per collection.
- Connection strings are scrubbed from connection-lost messages; secrets never appear.

## Data and compatibility

- `details` / `errorDetails` are optional fields; older renderers ignore them.

- `ConnectionStatus.lostSince?: string` (ISO time) on `connections:status` events and
  `connections:statuses`; older renderers ignore it.
- New channel `connections:reconnect` (`ConnectionIdRequest` → `ConnectionStatus`); in
  server mode it needs read access to the connection (like `connections:connect`) and
  checks the shared client of the connection for every user who has it open.
- No settings, no files on disk.

## Implementation notes

- Main: `ConnectionManager.watchTopology` / `reconnect`
  (`src/main/services/connections/connection-manager.ts`), `toQueryError`,
  `isUnauthorizedError`, `isConnectionLostError` (`src/main/services/query/mongo-errors.ts`),
  handler in `src/main/ipc/connections.ts`. Server: `SharedConnections.reconnect`, handler
  in `register-server-ipc.ts`, policy entry.
- Shared: `QUERY_ERROR_CODES.notAuthorized` / `connectionLost`, `SERVER_MESSAGE_CODES`
  (`src/shared/query/error-codes.ts`), `parseUnauthorizedMessage`
  (`src/shared/query/unauthorized.ts`).
- Renderer: `src/renderer/src/features/states/` (`ConnectionLostState`,
  `ConnectionLostBanner`, `NotAllowedState`, `EmptyResultState`, `emptyResultHints`,
  `formatElapsed`); `ErrorState` (query) picks the right state when it gets a
  `connectionId`; connections store `reconnect`; `EmptyState` gets a `warning` tone and a
  rich `message`, `StatusDot` a `lost` state, a `WifiOffIcon`.

## Tests

- Write errors: `write-error-summary.test.ts` (index name, `$jsonSchema` paths, items,
  `required` / `additionalProperties`, query operators, limit, BSON types of the key);
  `document-service.test.ts`, `paste.test.ts`, `bulk-service.test.ts`,
  `import-export-service.test.ts` (mongodb-memory-server) check that the details of real
  server errors reach the responses and the IPC envelope.

- `connection-manager.test.ts` (mongodb-memory-server): a server stopped while connected
  sets `lostSince` (state stays `connected`), operations fail with `connectionLost`,
  *Reconnect now* keeps the mark while the server is down, the mark disappears when it is
  restarted; reconnect of a closed connection connects.
- `query-service.test.ts`: a user with `read` on another database gets `notAuthorized` for
  find and count, and the server message names the command and database.
- `explorer-service.test.ts`: authorization errors of the explorer map to `notAuthorized`.
- `unauthorized.test.ts`, `empty-result-hint.test.ts` (case, typos, quotes, nested paths,
  operators, empty and truncated samples, limit), `elapsed.test.ts`,
  connections `store.test.ts` (reconnect keeps a lost connection open, reopens a failed one
  with the restore offer, failure), IPC and server channel-policy matrix.

## Alternatives considered

- A new `lost` connection state instead of `lostSince` on `connected`: every check of
  `state === 'connected'` (palette, tree, open tabs, history reopen) would have had to
  learn it, and a lost connection would have closed or hidden its tabs.
- Recreating the client on *Reconnect now*: heavier (SSH tunnel, TLS files) and not needed,
  since the driver keeps monitoring; it is still what happens for failed connections.

## Changelog

- 2026-12-16 — first version (@mongrove-maintainers)
- 2026-12-17 — write errors name the unique index and duplicated value of a duplicate key,
  and list the failed validation rules with the full `errInfo` (@manuxio)
- 2026-12-23 — "The request is not valid" shows the reason under it; after a failed change of
  the page size the selector shows the size that failed, so a smaller one can be chosen
  (@manuxio)
