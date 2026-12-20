---
title: MCP server
slug: mcp-server
status: implemented
area: mcp
authors: ["@mongrove-maintainers"]
created: 2026-12-14
since:
issue:
pr:
superseded_by:
---

# MCP server

## Summary

Mongrove exposes a [Model Context Protocol](https://modelcontextprotocol.io) server, so AI
assistants and other MCP clients (Claude Desktop, Claude Code, IDEs, …) can explore and
query MongoDB **through the connections already saved in Mongrove**, with the same safety
rules as the app: per-connection permissions, read-only by default, confirmation for
writes, limits on what is returned, and every call recorded in the query history.

## Problem

Giving an AI assistant access to MongoDB today means handing it a connection string with
credentials, with no control over what it reads or writes and no record of what it did.
Mongrove already knows the connections, the environments (production, test, …) and the
user's safety preferences; it can be the controlled gateway instead.

## User experience

### Turning it on
- **Settings › MCP server** (mockup: [`17-mcp-settings.png`](../docs/mockups/17-mcp-settings.png)). Off by default.
- When it is turned on, Mongrove shows ready-to-copy configuration for common clients
  (Claude Desktop, Claude Code, generic JSON).
- **Connections exposed**: a table of saved connections with an access level each:
  - **Hidden** (default for every connection): MCP clients do not even see it;
  - **Read**: list, find, count, aggregate (without `$out` / `$merge`), explain, indexes, status;
  - **Read and write**: also insert, update, delete, create index, each one **confirmed by
    the user in Mongrove** unless they turn confirmation off for that connection.
- **Databases exposed**, for each connection that is not hidden:
  - **All**: every database of the connection, including databases created later;
    `admin`, `local` and `config` are excluded unless ticked explicitly;
  - **Selected only**: just the ticked databases; databases created later are **not**
    exposed until the user ticks them.
  - Default when a connection is first exposed: *Selected only*, with nothing ticked, so the
    user chooses consciously.
  - **Query history** (desktop only), for each connection that is not hidden: a *Share*
    switch, **off by default**, that lets `query_history` read the user's recent queries on
    that connection. Queries may contain sensitive values (customer ids, e-mails in filters),
    so the user turns it on per connection. Connections saved before the switch existed
    read as off.
  - Connections whose environment is *Production* cannot be set to *Read and write*
    without typing the connection name, and confirmation for writes cannot be turned off.
- **Clients**: the first time a new MCP client connects, Mongrove asks the user to allow it
  (client name and version as reported by the client). Allowed clients can be revoked.

### While it runs
- A status item in the app's bottom bar: "MCP · 2 clients", with a menu: pause all,
  open activity, settings.
- **Write confirmation** (mockup: [`18-mcp-confirm.png`](../docs/mockups/18-mcp-confirm.png)): when an MCP call needs
  confirmation, Mongrove opens a **modal dialog** and the user has **60 seconds** to answer.
  - Mongrove comes to the front; if it is minimised or in the tray, a system notification
    opens it.
  - The dialog shows: the client, the tool, connection / database / collection with the
    environment label and the connection colour as the top border, the exact operation in
    shell syntax, how many documents it would touch (counted just before), a few sample
    documents on request, and the reason the client gave, if any.
  - The operation is **never cut**. What the write does comes first (the update and its
    options, e.g. `upsert`), the filter last, each part at most 20,000 characters; an insert
    shows how many documents and every one of them (at most 100,000 characters). A write
    that cannot be shown in full is **denied without asking** ("denied: the operation is
    too large to be shown in full for confirmation…"), so padding cannot hide anything.
  - A **TTL index** (`create_index` with `expireAfterSeconds`) is treated as destructive: a
    warning says MongoDB will delete documents by itself, with the number of documents that
    would expire as soon as it is built (counted just before, when the index has one key).
  - A **visible countdown** (seconds and a shrinking bar). At 0 the call is **denied**,
    nothing is changed and the client receives "denied: no answer within 60 seconds".
  - Buttons: **Deny** (default focus, also Esc) and **Allow once**. Enter does not allow.
  - Option *Trust for 10 minutes*: the same tool on the same connection, database and
    collection is allowed without asking for 10 minutes, for the same client session (server
    mode: the same user and token or OAuth client). Not available on production
    connections, for TTL indexes, for `deleteMany`, or for writes touching more than 100
    documents: those are asked every time.
  - Several requests at once are queued; each one gets its own 60 seconds from when it is
    shown.
  - The outcome (allowed, denied, timed out) is saved in the query history.
- **Activity**: every MCP call appears in the query history with type *MCP*, the client
  name (as the client reports it), the arguments (the first 500 characters, with the
  SHA-256 and length of the full arguments and of the confirmed operation), duration,
  result size and outcome. Calls that name no connection (such as `list_connections`) are
  recorded too, under the connection name *MCP*. The history can be filtered by type *MCP*.
- **Pause / kill switch**: pausing rejects every call immediately with a clear message,
  without stopping the server.

### Errors and limits as the client sees them
Every error is returned as an MCP tool error with a readable message: connection hidden,
access level too low, write denied by the user, timeout, result truncated.

## Behaviour details

### Transports
- **Streamable HTTP** on `127.0.0.1` only, on a configurable port (default 27097), with a
  bearer token generated by Mongrove (shown once, can be regenerated, stored with
  `safeStorage`).
- **stdio**: for clients that only start local commands. The launcher is Mongrove's own
  executable run in Node mode (`ELECTRON_RUN_AS_NODE=1`) with the small script
  `out/main/mcp-bridge.js` (a plain `--mcp-stdio` flag on the app does not work: an
  Electron app has no usable stdin on Windows). Settings › MCP server shows the exact
  command, arguments and environment. It forwards to the running Mongrove over a local
  socket / named pipe; if Mongrove is not running it starts it minimised.
- The desktop app never listens on other network interfaces. Remote access is provided only
  by server mode (see below).

### Tools

Read tools (available at *Read* and above):

| Tool | What it does |
|---|---|
| `list_connections` | Exposed connections: id, name, environment, access level. **No hosts, users or secrets.** |
| `list_databases` | Exposed databases of a connection, with size. |
| `list_collections` | Collections and views of a database, with document count estimate. |
| `collection_schema` | Field paths and BSON types from a `$sample` of documents (size configurable, max 1,000). |
| `find` | filter, projection, sort, skip, limit (default 20, max 500). |
| `count` | `countDocuments` with filter. |
| `aggregate` | Pipeline of allowed stages only (`$match`, `$group`, `$project`, `$lookup`, …; an allowlist, so `$out`, `$merge`, `$currentOp`, `$collStats`, `$indexStats` and unknown stages are refused); `$function` / `$where` / `$accumulator` rejected. |
| `explain` | `explain("executionStats")` for a find or aggregate. |
| `list_indexes` | Indexes with options and usage (`$indexStats`). |
| `server_status` | Summary of `serverStatus`, replica set members and current slow operations. |
| `query_history` | The user's recent queries on a collection (lets the assistant reuse them). Only on connections where the user turned *Query history* on; otherwise a tool error ("not enabled for this connection"). |

Write tools (only at *Read and write*, each confirmed as above):

| Tool | What it does |
|---|---|
| `insert_documents` | Insert up to 1,000 documents. |
| `update_documents` | `updateOne` / `updateMany` with filter and update. |
| `delete_documents` | `deleteOne` / `deleteMany` with filter; an empty filter is always rejected. |
| `create_index` | Create an index (shows the full command in the confirmation; a TTL index is confirmed as destructive). |

Not exposed: SmartShell / arbitrary JavaScript, users and roles, dropping databases or
collections, `killOp`, import/export, GridFS file content.

### Database scope
- Every tool that takes a database checks it against the connection's exposed databases
  **before** contacting the server.
- A database that is not exposed gets the same error as one that does not exist
  ("database not found or not exposed"), so clients cannot discover hidden names.
- `aggregate` pipelines are checked too: `$lookup`, `$graphLookup` and `$unionWith` may only
  reference collections of exposed databases (they work within the same database, so this
  is enforced by checking the pipeline's database).
- `server_status` is available when at least one database of the connection is exposed and
  never lists operations on databases that are not exposed.

### Arguments and results
- Filters, projections, pipelines and documents are accepted as **Extended JSON** (relaxed
  or canonical); the same tolerant parser as *Paste documents* also accepts shell syntax.
- Results are returned as Extended JSON relaxed text, so types survive (`$oid`, `$date`,
  `$numberDecimal`, …).
- Limits, all configurable in settings: max documents per result, max response size
  (default 256 KB; beyond it the result is cut and says so), `maxTimeMS` (default 30 s),
  binary fields replaced by a placeholder with their length.
- Results are read from the cursor in batches of at most 100 documents and serialised one
  by one; reading stops as soon as the response limit is passed, so a large result is
  never held in memory. `collection_schema` analyses its sample as it arrives and stops
  after 16 MB of documents.
- At most 4 tool calls run at once per client session or token (server mode: per token
  or OAuth grant), and 32 in total; more get "too many MCP calls are running at once".
- Reads use the connection's read preference (secondaries when configured).

### Resources
- `mongrove://connections/{id}/databases/{db}/collections/{coll}/schema`: the sampled schema,
  so clients that support resources can attach it to the context.

## Server mode (Docker / Kubernetes)

In server mode (`features/server-mode.md`) the same MCP server runs inside the Mongrove
server, for remote MCP clients. Tools, database scope, arguments, results, limits and audit
are identical to the desktop app. What changes is how the client connects, who it acts as,
and where confirmations appear.

### Endpoint

- **Streamable HTTP** at `/mcp` on the server's public URL (behind the ingress), not on
  `127.0.0.1`. There is no stdio transport in server mode.
- **Turning it on:** an admin turns MCP on for the whole server in **Administration › MCP**
  (off by default).
- **Configuration help:** each user's **user menu › MCP** shows the ready-to-copy client
  configuration (Claude Desktop, Claude Code, generic JSON) with the server URL.

### Authentication

Every MCP request carries `Authorization: Bearer <token>`. A request without a valid token
gets `401` with a `WWW-Authenticate` header pointing to the protected resource metadata.
Two kinds of token are accepted.

1. **OAuth 2.1**, following the MCP authorization specification:
   - **Resource metadata.** Mongrove is the *resource server*. It publishes OAuth 2.0
     Protected Resource Metadata (RFC 9728) at `/.well-known/oauth-protected-resource`,
     which names the authorization server.
   - **Which authorization server:**
     - Mongrove runs a minimal built-in authorization server, with either sign-in provider.
       It provides authorization server metadata (RFC 8414), dynamic client registration
       (RFC 7591), the authorization code flow with PKCE (S256 only), and short-lived access
       tokens (1 h) plus rotating refresh tokens. All of it is stored server-side, as hashes
       only.
     - **User authentication is delegated** to the configured sign-in: the simulated page
       with the mock provider, the company identity provider with `MONGROVE_AUTH=oidc`
       (`features/server-mode.md`, "OpenID Connect provider"). A user without a Mongrove
       session goes through that sign-in, then sees the consent page.
     - *Not chosen:* making the company identity provider the MCP authorization server
       (Mongrove validating its access tokens). It would need dynamic client registration
       and resource indicators (RFC 8707) at the provider, which most corporate providers do
       not offer to arbitrary MCP clients, and it would lose Mongrove's own consent page,
       client list and revocation.
   - **Consent and revocation.** The first time a client gets a token for a user, the user
     sees a consent page: client name and the user's own access summary. They allow or deny.
     Later authorizations skip it only for the redirect URI the grant last used: another
     one (for example another loopback port, which may be another local program) shows the
     consent page again. Allowed clients are listed in **user menu › MCP › Connected
     clients** and can be revoked.
   - **Dynamic registration limits.** At most 10 registrations per client address per hour
     (`429` after that). Clients nobody granted are forgotten after 24 hours; at 1,000
     clients registration answers `503` instead of pushing out recent ones.
   - **No token passthrough.** Tokens are never forwarded to MongoDB or any other service.
2. **Personal access tokens**, for clients without OAuth support:
   - **Creation.** Created in **user menu › MCP › Personal tokens**: name, expiry (max 1 year,
     default 90 days), optional restriction to some connections, and optional *read only*.
   - **Shown once.** The value is shown once (`mgv_pat_…`) and stored as a hash. The last use
     time and client are shown.
   - **Revocation.** Revocable by the user, and by admins in **Administration › MCP**, which
     lists every token of every user (never the value).

When a user is removed, every OAuth grant and personal token of theirs is revoked, and
their sessions end. Disabling a local account, or resetting its password, revokes them
too; and every bearer token and token request of a user who no longer exists or is
disabled is refused, even before the revocation.

### Permissions

A tool call acts **as the authenticated user**. Its effective access to a connection is the
most restrictive of these, so access never exceeds what the user has in the web UI:

- the user's access, direct or through groups (`features/server-mode.md`);
- the connection's MCP level and exposed databases, set by an admin per connection
  (Hidden / Read / Read and write; the same rules as in the desktop app, production guards
  included);
- the token's restrictions (connections, read only).

### Write confirmation

- **Where it appears:** the confirmation dialog appears in the user's open Mongrove browser
  tabs (the most recently active one), with the same 60-second countdown, contents and
  buttons as the desktop app. With several server replicas the tab may be on any of them
  (`features/server-replicas.md`, "MCP write confirmations").
- **Several tabs:** if the tab showing the dialog closes, the request moves to the user's
  next most recently active tab, on any replica, without restarting the queue.
- **Without an open tab:** if the user has no Mongrove tab open, the call is denied
  immediately with "denied: no Mongrove session open to confirm the write".
- **Production:** writes on production connections are always confirmed.
- **Trust for 10 minutes:** works per user, token or OAuth client, connection, database and
  collection, with the same exceptions as in the desktop app.

### Audit

Every MCP call is recorded with the user, the client name (marked as reported by the
client), the token kind, the token or grant id and the OAuth client id, the first 500
characters of the arguments with the SHA-256 and length of the full arguments, and for
writes the SHA-256 and length of the operation text the user confirmed. Admins can see every
user's MCP activity in **Administration › MCP › Activity**.

### HTTPS

OAuth clients require HTTPS (except on `localhost`), so the OAuth flow needs TLS on the
ingress. Personal access tokens also work over plain HTTP on a trusted network. The server
logs a warning when MCP is enabled and `MONGROVE_PUBLIC_URL` is not https.

### Configuration (server mode)

| Variable | Meaning |
|---|---|
| `MONGROVE_MCP` | `on` / `off`, the initial state of the admin switch (default `off`) |
| `MONGROVE_AUTH`, `MONGROVE_OIDC_*` | The sign-in used by the OAuth flow (see `features/server-mode.md`) |

## Safety

- **Credentials never leave Mongrove**: no connection strings, hosts, user names or
  passwords in any tool result or error.
- Hidden by default; access granted per connection; production is guarded as above.
- Writes always confirmed on protected connections; the confirmation shows the exact
  operation and how many documents it touches.
- No code execution: no shell tool, and server-side JavaScript operators rejected.
- Limits on result size, document count and execution time protect both the server and the
  client's context window.
- Desktop: bound to `127.0.0.1` with a bearer token; new clients must be approved; kill switch.
- Server mode: OAuth 2.1 with audience-bound tokens, or hashed, expiring, revocable personal
  tokens; acts as the signed-in user and never exceeds their web access; admin kill switch.
- Every call is audited in the query history.

## Translations

The UI (settings page, confirmation dialog, status item, history labels) is translated like
the rest of the app. **Tool names, descriptions and error messages sent to MCP clients stay
in English**: they are read by language models and must be stable.

## Data and compatibility

- New settings: enabled, port, token (in `safeStorage`), limits, allowed clients, access
  level and confirmation setting per connection.
- MCP protocol: current stable revision supported by the official TypeScript SDK; tested with
  Claude Desktop and Claude Code.

## Implementation notes

- `@modelcontextprotocol/sdk` (official TypeScript SDK) in the **main process**:
  `src/main/services/mcp/` (server, tools, permission checks, limits, audit).
- Tools call the same services as the UI (`QueryService`, `AggregationService`, …): no second
  code path to the database.
- Confirmation dialog and client approval go through IPC to the focused window (or open
  one); the tool call waits for the answer.
- Tool input schemas with `zod`.
- stdio: Mongrove's executable in Node mode runs `out/main/mcp-bridge.js`; the
  configuration is generated by Settings › MCP server (see "Desktop implementation").
  A `mongrove mcp` wrapper on the PATH is not installed yet.

### Server mode implementation (2026-12-15)

- **Core** (`src/main/services/mcp/`, Electron-free): `tools.ts` (14 tools with zod input
  schemas), `mcp-server.ts` (builds an SDK `McpServer` per caller; every call is wrapped with
  error handling and audit), `access.ts` (`combineAccess`: the minimum of the user's access,
  the connection's MCP level and the token's restriction; `createPrincipal`,
  `createDesktopPrincipal`), `ejson.ts` (EJSON or shell-syntax input, relaxed EJSON output,
  binary placeholders, truncation), `guards.ts` (refused stages and server-side
  JavaScript), `write-service.ts`, `schema.ts`, `sanitize.ts` (hosts, user names and
  connection strings removed from every message). Ports in `types.ts`: `McpPrincipal`,
  `McpClientSource`, `McpConfirmPort`, `McpAuditSink`, `McpTrustStore`, `McpLimits`.
- **Per-connection settings**: `ConnectionConfig.mcp` (`McpConnectionSettings`: `level`,
  `databases: { mode: 'all' | 'selected', names }`, `confirmWrites`, `queryHistory`),
  optional and additive. A missing field reads as hidden / selected none / confirm writes /
  no query history; production connections
  always confirm. Validated by `validateMcpSettings` (`src/shared/connections/validate.ts`).
- **Server** (`src/server/mcp/`): `mcp-endpoint.ts` serves `/mcp` statelessly (a new SDK
  server and `StreamableHTTPServerTransport` per request, JSON responses; `GET` and
  `DELETE` answer 405). `auth/` holds the authorization server and the token store
  (`mcp-credentials.json`, hashes only). `confirm-broker.ts` sends confirmations to the most
  recently active tab of the user. `audit-log.ts` writes `mcp-activity.jsonl` (rotated at
  5 MB, one old file kept). `mcp-switch.ts` keeps the admin switch in `mcp.json`.
- **Endpoints**: `/mcp`, `/.well-known/oauth-protected-resource[/mcp]`,
  `/.well-known/oauth-authorization-server`, `/oauth/register`, `/oauth/authorize`,
  `/oauth/token`, `/oauth/revoke`. The issuer is `MONGROVE_PUBLIC_URL`; the resource is
  `<MONGROVE_PUBLIC_URL>/mcp`.
- **IPC** (additive): `mcp:status`, `mcp:listTokens`, `mcp:createToken`, `mcp:revokeToken`,
  `mcp:listGrants`, `mcp:revokeGrant`, `mcp:answerConfirmation` (policy `user`, owner checked
  by the handler); `mcp:setEnabled`, `mcp:setConnectionSettings`, `mcp:connectionDatabases`,
  `mcp:listAllCredentials`, `mcp:adminRevoke`, `mcp:listActivity` (policy `admin`). Events:
  `mcp:confirmRequest`, `mcp:confirmClosed`, `mcp:changed`.
- **Renderer** (`src/renderer/src/features/mcp/`): user menu › MCP, Administration › MCP,
  and the confirmation dialog, mounted once in `App`.

Details that differ from the sections above:

- **Audit in server mode** goes to the server's activity log (Administration › MCP ›
  Activity), not to the query history: the query history does not exist yet. The
  `query_history` tool is not available for the same reason.
- **Clients**: in server mode a client is identified by its OAuth grant or by the personal
  token; there is no separate "allow this new client" prompt (the OAuth consent page plays
  that role). The client name shown in confirmations and in the activity log is the
  `clientInfo` the client sent in `initialize`, else the OAuth client name, else its
  User-Agent.
- **Pause** in server mode is the admin switch: off rejects every request with 503 and the
  OAuth endpoints answer 404.
- **Read preference**: reads use the connection's read preference.
- **Database names** in `server_status` slow operations are filtered to the exposed ones;
  replica set members are numbered instead of named (member names are host names).
- **Writes** use the driver directly (`write-service.ts`), not the document-editing service
  of the UI (`document-service.ts`): MCP writes have their own confirmation flow.
- **OAuth details**: access tokens last 1 hour, refresh tokens 30 days and rotate on every
  use; codes last 5 minutes and are single-use (reusing one drops what it issued);
  presenting an already-used refresh token removes the whole grant. A grant works for at
  most 90 days after the user last authorized the client (consent, or a new authorization
  while signed in): then refreshing fails and the client must send the user through sign-in
  again, so access derived from an old sign-in (such as OIDC groups) does not live on
  through refresh tokens. Without a `resource`
  parameter, tokens are bound to `<MONGROVE_PUBLIC_URL>/mcp`. Redirect URIs must match
  exactly, except the port of loopback `http` redirects (RFC 8252); `https`, loopback `http`
  and private-use schemes are accepted. Redirects carry `iss` (RFC 9207). Registration is
  capped at 1,000 clients (the oldest never-granted client is evicted).
- **Consent page**: the form posts only a server-side request id (bound to the session,
  single-use, also the CSRF token) and the decision; its CSP allows `form-action` to the
  client's redirect origin, as browsers check it against the redirect. An existing grant
  skips the page, except right after the sign-in page (whose own `form-action 'self'` would
  block the redirect to the client).

### Desktop implementation (2026-12-16)

- **Core reuse**: the desktop server is built from the same Electron-free core as server
  mode (`buildMcpServer`, the tools, `combineAccess`, limits, guards, sanitising). The
  per-connection rules (production needs the typed name for *Read and write*, database
  listing) live in `src/main/services/mcp/settings-rules.ts`, shared by both modes.
- **Desktop modules** (`src/main/services/mcp/desktop/`):
  - `desktop-settings.ts`: `mcp-desktop.json` in the user data folder (enabled, paused,
    port, limits, allowed clients) and the bearer token (`mgv_` + 32 random bytes,
    base64url) encrypted with `safeStorage`. It is compared in constant time
    (SHA-256 + `timingSafeEqual`) and can be regenerated. Without secure storage the token
    is kept in memory only (a new one at every start, flagged in the page).
  - `http-server.ts`: Streamable HTTP on `127.0.0.1` only, path `/mcp`. Checks in this
    order: `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, `Origin` absent or the
    same loopback origin (`null` refused), both against DNS rebinding (403), then the
    bearer token (401 with `WWW-Authenticate`). Stateful sessions (`mcp-session-id`),
    at most 64, closed after 1 hour idle; request bodies up to 4 MB.
  - `pipe-server.ts`: the local socket of the stdio launcher, a named pipe on Windows
    (`\\.\pipe\mongrove-mcp-<hash of the user data folder and the launcher secret>`, so
    other users cannot predict or pre-create it), else `mcp.sock` in the user data folder
    (mode 0600); when that path is too long, a user-private folder (`$XDG_RUNTIME_DIR`, the
    per-user temporary folder on macOS, else `~/.mongrove-mcp`, mode 0700), never a shared
    `/tmp`. The launcher must first send `MONGROVE-MCP-AUTH <secret>` (within 5 seconds):
    the secret is in `mcp-bridge.key` in the user data folder (mode 0600), and its path
    reaches the launcher through `MONGROVE_MCP_KEY_FILE` in the client configuration. A
    wrong or missing secret closes the connection. The client still has to be approved.
  - `session-hub.ts`: every session (HTTP or stdio) goes through a gate that sees each
    message. `initialize` asks the user to approve a new client (by the `clientInfo` name
    and version; the same name is asked once even with several sessions). Denied, or no
    answer within 60 seconds, closes the session with an error. Allowed clients are
    remembered and listed in settings; revoking one closes its sessions at once. While
    paused, `tools/call` returns a tool error and `resources/read` an error, and new
    clients are refused; `ping` and listings still work.
  - `desktop-prompts.ts` / `prompt-queue.ts`: confirmations and approvals, one shown at a
    time, each with its own 60 seconds from when it is shown, denied by default. They go
    to the focused window (else the last one, else a new one); if Mongrove was not in
    front it is restored, its taskbar entry flashes and a system notification appears.
  - `history-bridge.ts`: every call is saved in the query history with type `mcp`,
    the client, tool, arguments, duration, result size and outcome (`ok`, `error`,
    `denied`, `timeout`); `query_history` reads the user's recent find, count, explain and
    aggregate queries on a collection (desktop only).
  - `desktop-mcp-service.ts`: starts and stops the listeners, applies settings, reports
    the state (`running`, `error` with *port in use*) to every window.
- **Launcher**: `src/main/mcp-bridge.ts` (built to `out/main/mcp-bridge.js`, Node
  built-ins only). Arguments: the socket path, then the arguments that start Mongrove;
  environment: `MONGROVE_MCP_KEY_FILE`, the secret file it sends first.
  If the socket is not there it starts Mongrove with `--mcp-background` (no splash, first
  window minimised, ignored by an already running instance) and retries for 30 seconds.
- **Client configuration** (generated by the page, ready to copy):
  - Claude Desktop (`claude_desktop_config.json`: `%APPDATA%\Claude\` on Windows,
    `~/Library/Application Support/Claude/` on macOS): `command` = Mongrove's executable,
    `args` = the launcher script and socket, `env` = `{ "ELECTRON_RUN_AS_NODE": "1",
    "MONGROVE_MCP_KEY_FILE": "<user data folder>/mcp-bridge.key" }`.
  - Claude Code: `claude mcp add --transport http mongrove http://127.0.0.1:<port>/mcp
    --header "Authorization: Bearer <token>"`, or through stdio
    `claude mcp add mongrove -e ELECTRON_RUN_AS_NODE=1 -e MONGROVE_MCP_KEY_FILE=<file> --
    <executable> <script> <socket>`.
  - Other clients: generic JSON with the URL and the `Authorization` header.
- **Settings › MCP server** (mockup 17): on/off, pause, state, client configurations, the
  token (show, copy, regenerate with confirmation), allowed clients (connected badge, last
  call, revoke), port, limits (max documents, response size, time limit) and the
  connections table shared with server mode. Hidden in server mode.
- **Status bar**: "MCP · N clients" (or paused / off / error) with pause or resume, open
  activity (the history filtered by type *MCP*) and settings.
- **IPC** (additive; all `denied` in server mode): `mcp:desktopStatus`, `mcp:desktopUpdate`,
  `mcp:revealToken`, `mcp:rotateToken`, `mcp:revokeClient`, `mcp:answerClientApproval`,
  `mcp:pendingPrompts`; events `mcp:desktopChanged`, `mcp:clientApprovalRequest`,
  `mcp:clientApprovalClosed`. The desktop also handles `mcp:answerConfirmation`,
  `mcp:setConnectionSettings` and `mcp:connectionDatabases`.
- **Resource**: `mongrove://connections/{connection}/databases/{database}/collections/{collection}/schema`
  (both modes) runs `collection_schema` with the same access checks and audit.

Decisions where this file was silent or could not be followed:

- The stdio launcher runs in Node mode instead of `Mongrove --mcp-stdio` (Windows has no
  usable stdin in an Electron app); the `mongrove mcp` PATH wrapper is not installed yet.
- Clients are identified by the name they report in `initialize`; a client that changes
  its name is asked again. The name is self-reported, so "Trust for 10 minutes" is tied to
  the session that gave it, never to the name.
- Pause is saved, so it lasts across restarts.
- MCP calls open the connection in the app's connection manager, so an exposed connection
  used by a client appears as open in the sidebar.
- `list_connections` has no connection: it is saved in the history under the connection
  name *MCP* (id `mcp`).
- There is no tray yet: a Mongrove started by the launcher opens minimised.
- Changing a connection's environment to production in the connection dialog does not
  lower an existing *Read and write* level; writes on it are always confirmed anyway.
## Tests

- Unit: permission matrix (hidden / read / read-write × production / other × all / selected databases), hidden database names never appear in any result or error, rejected
  pipeline stages, empty-filter delete, limits and truncation, secrets never present in any
  output (scan of every tool result in tests).
- Integration on `mongodb-memory-server` with an in-process MCP client from the SDK.
- End-to-end: Claude Desktop configuration from the settings page connects and lists
  connections.
- Desktop (`src/main/services/mcp/desktop/*.test.ts`, real HTTP server and socket on
  `mongodb-memory-server`): token required and rotated, Host / Origin checks, port in use,
  client approval (asked once, denied, timed out, revoked), pause, access matrix with
  production rules, exposed databases, limits and truncation, write confirmation (allow,
  deny, timeout) through a fake prompt target, the schema resource, history entries, and
  no secrets in any output.

## Alternatives considered

- **Separate MCP server package** reading Mongrove's config files: would have to read
  credentials outside the app and duplicate safety rules. Rejected.
- **Exposing SmartShell**: most flexible, but arbitrary code cannot be checked or limited.
  Rejected for now; may come back as an opt-in, per-connection, always-confirmed tool.

## Changelog

- 2026-12-14 — first version (@mongrove-maintainers)
- 2026-12-14 — confirmation modal with 60-second countdown (@mongrove-maintainers)
- 2026-12-14 — databases exposed per connection: all or selected (@mongrove-maintainers)
- 2026-12-14 — stdio launcher clarified: `--mcp-stdio` flag and `mongrove mcp` wrapper (@mongrove-maintainers)
- 2026-12-15 — server mode: `/mcp` endpoint, OAuth 2.1 (built-in authorization server with
  the mock provider) and personal access tokens, acting as the signed-in user (@manuxio)
- 2026-12-15 — server mode implemented: MCP core shared with the desktop app, `/mcp`
  endpoint, OAuth 2.1 authorization server, personal access tokens, confirmation in the
  browser, activity log, Administration › MCP and user menu › MCP. Desktop transports and
  settings page still to do; see "Server mode implementation" (@manuxio)
- 2026-12-16 — server mode: the built-in authorization server is used with the OpenID
  Connect provider too, delegating user sign-in to it (instead of the provider acting as
  the authorization server) (@manuxio)
- 2026-12-16 — desktop implemented: Streamable HTTP on 127.0.0.1 with a bearer token,
  stdio launcher (Node mode) over a local socket, Settings › MCP server, client approval,
  pause, limits, status bar item, confirmations in the app, activity in the query history,
  `query_history` tool and the schema resource (@manuxio)
- 2026-12-17 — `query_history` is opt-in per connection: a *Query history* switch in
  Settings › MCP server, off by default; existing configurations read as off (@manuxio)
- 2026-12-17 — security hardening: confirmations never cut the operation (update and
  options before the filter, every inserted document; denied without asking when it does
  not fit); TTL indexes confirmed as destructive with the count of expiring documents;
  "Trust for 10 minutes" limited to one collection, at most 100 documents, never
  `deleteMany` or TTL indexes, and tied to the client session; results streamed with a
  byte limit and concurrent calls capped; audit with hashes of the full arguments and the
  confirmed operation, credential and OAuth client ids, calls without a connection
  recorded; more values hidden from messages (TLS and SSH key paths, proxy hosts, the
  `server_status` error); pipeline stages allowlisted; stdio socket with an unpredictable
  Windows pipe name, a user-private folder on Linux and a secret handshake
  (`MONGROVE_MCP_KEY_FILE`: copy the client configuration again); OAuth dynamic
  registration rate-limited with ungranted clients expiring after 24 hours; consent asked
  again when the redirect URI changes (@manuxio)
- 2026-12-17 — credentials of removed or disabled users are refused on every request, and
  revoked when a local account is disabled or its password reset; OAuth grants expire
  90 days after the user last authorized the client (`authorizedAt`) (@manuxio)
- 2026-12-18 — the copied stdio command keeps a trailing backslash inside quotes (Windows argv quoting) (@manuxio)
- 2026-12-20 — server mode with several replicas: write confirmations reach the user's
  most recent tab on any replica, and move to the user's other tab when the shown one
  closes (@manuxio)
