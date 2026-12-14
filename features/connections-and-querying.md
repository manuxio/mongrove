---
title: Connections, explorer tree and collection queries
slug: connections-and-querying
status: implemented
area: connections
authors: ["@mongrove-maintainers"]
created: 2026-12-14
since:
issue:
pr:
superseded_by:
---

# Connections, explorer tree and collection queries

## Summary

The Phase 1 core of Mongrove: saved connections (direct, replica set, URI, TLS, SSH tunnel)
with encrypted secrets, environment protection, the tree of open connections, tabs and the
collection query tab with tree/table results, Query Code and Explain. The behaviour is
specified in `PROJECT.md` §1–§4, §13 and §16; this file records the decisions taken while
implementing it that `PROJECT.md` leaves open.

## Problem

`PROJECT.md` describes what these features do but not every detail a tester needs. This file
fills those gaps so the behaviour is documented in one place.

## User experience

- **Connect** in the top bar opens the connection manager (mockup 12). It has a searchable
  list grouped by the connection's group, a detail pane with *Safety and appearance* edited
  in place (saved automatically), and the actions New connection, Paste URI, Edit,
  Duplicate, Delete… and Connect. Double-click or Enter on a connection connects.
- **Connection dialog** (mockup 04): tabs General, Authentication, TLS, SSH tunnel, Advanced;
  *Test connection* shows the topology, replica set name and time, or a translated error.
- **Tree**: shows open connections only. The environment badge comes before the connection
  name so it stays visible in a narrow sidebar. *Collection history* is shown disabled until
  the history feature exists.
- **Tabs**: a new tab every time a collection is opened (several per collection allowed),
  reorderable by drag, closed with ×, middle-click or Ctrl+W; Ctrl+Tab / Ctrl+Shift+Tab
  cycle through them.
- **Warning bar**: full width under the top bar (mockup 15), in the connection's colour,
  with *Unlock editing in this tab* / *Lock editing*. Unlocking a tab of a production
  connection asks for confirmation.
- **Query tab**: Run (Ctrl+Enter; F5 when the focus is in the tab), Run count, Stop, read
  preference and timeout per tab, live validation of the Query/Projection/Sort fields with
  line and column of the error.

## Behaviour details

- **Duplicate** names the copy `Name (2)`, `Name (3)`, … (language-neutral) and places it
  after the original. Secrets are copied too.
- **URIs**: credentials never stay in a saved URI. The user name moves to the
  authentication settings, the password to the encrypted secrets. A `mongodb://` URI with one
  host becomes a *direct* connection, with `replicaSet` a *replica set* connection; other
  URIs (SRV, several hosts without a replica set) are kept as *URI* connections.
- **Secrets** are stored only when `safeStorage` encryption is available. On Linux the
  `basic_text` backend counts as unavailable. Otherwise saving fails with a clear error;
  nothing is ever written in plain text.
- **SSH**: a local port on 127.0.0.1 is chosen automatically. Replica sets over SSH connect
  directly to the first seed host (`directConnection`). SRV URIs over SSH are refused. With
  TLS through a tunnel the certificate is still checked against the real host name.
- **Saving an open connection** does not reconnect it; the new settings apply on the next
  connect.
- **Disconnecting** closes the connection's tabs; a connection in error keeps them. The
  closed tabs (with their query fields, not their results) are remembered for that
  connection, shared by all windows and kept across restarts (at most 50 per connection).
  When the user connects again, the window they connect from offers to restore them
  (*Restore* / *Not now*, with *Don't ask again*), or restores them silently or never,
  according to Settings › Connections › *When reconnecting, reopen the last tabs*.
  Deleting a connection forgets its tabs.
- **Timeout**: the tab's value, else the connection's default, else none (a Settings default
  arrives with the Settings page). A tab value of 0 means no timeout.
- **Pagination**: each page is read with skip/limit on top of the user's skip/limit; one extra
  document is read to know whether a next page exists. The total count runs in the
  background after a find and can be cancelled.
- **Stop** aborts the request in Mongrove and kills the server operation (found by its
  `comment`) when the user has the privilege.
- **Workspace colour**: the per-connection switch "Show this colour in the workspace"
  decides whether the connection's colour shows in the workspace when one of its tabs is
  active; *how* it shows is a global choice in Settings › Appearance › *Connection colour
  in the workspace*: None, Line (default: a 3 px line under the top bar), Border (a 2 px
  frame around the main area) or Tint (the chrome mixed with the colour at a chosen
  strength, lowered per colour and theme so text keeps a contrast of at least 4.5:1). See
  `features/settings.md`. The switch's hint points to that setting.

## Translations

New namespaces: `connections`, `ui`, `explorer`, `tabs`, `environment`, `query`, `results`,
`errors`. Error codes sent by main are i18n keys of the `errors` namespace
(`errors:connection.authFailed`); messages returned by the server are shown as they are.
BSON type names and MongoDB names are not translated.

## Safety

- Read-only by default per connection; editing is unlocked per tab, with confirmation on
  production connections.
- Passwords and passphrases never reach the renderer, logs, errors or `connections.json`
  (covered by tests).
- Query fields are parsed with `ejson-shell-parser` in strict mode after a syntax check with
  `acorn`; no code is ever executed (`$where` / `$function` bodies are kept as strings and run
  only by the server).

## Data and compatibility

- New files in the app data folder: `connections.json`, `secrets.json` (encrypted values).
- BSON values cross IPC as canonical EJSON; results are read with `promoteValues: false`, so
  Int32, Int64, Double and Decimal128 stay distinct.

## Implementation notes

Main: `services/connections`, `services/secrets`, `services/explorer`, `services/query`,
`ipc/{connections,dialog,explorer,query}.ts`. Shared: `shared/connections`, `shared/query`.
Renderer: `features/{connections,explorer,tabs,environment,query,results}`. New dependencies:
`ssh2`, `ejson-shell-parser` (with an npm override to accept `bson` 7), `acorn`,
`@tanstack/react-table`, `@tanstack/react-virtual`, `radix-ui`.

## Tests

Unit and integration tests on `mongodb-memory-server` (standalone, one-member replica set,
server with authentication) and an in-process SSH server: connection options, URI parsing,
secrets, connect/test/status events, SSH tunnel errors, explorer, find/count/explain,
timeout and cancel, parser safety, shell formatting round trips. The end-to-end flow
(connect, tree, query, table, Explain, language and theme switch) was checked by driving the
packaged renderer with Playwright.

## Open questions

- **SSH host keys are not verified yet**: every server key is accepted. A known-hosts store
  with a fingerprint confirmation on first connection is needed before 1.0.
- Should Settings get a default query timeout now, or with the Settings page (Phase 6)?

## Changelog

- 2026-12-14 — first version (@mongrove-maintainers)
- 2026-12-15 — tabs of a disconnected connection are remembered and offered again on reconnect (@mongrove-maintainers)
- 2026-12-15 — the workspace tint switch becomes "Show this colour in the workspace"; the style (none, line, border, tint) and the tint strength are chosen in Settings › Appearance (@mongrove-maintainers)
