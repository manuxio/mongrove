---
title: Server mode (Docker / Kubernetes)
slug: server-mode
status: accepted
area: other
authors: ["@manuxio"]
created: 2026-12-15
since:
issue:
pr:
superseded_by:
---

# Server mode (Docker / Kubernetes)

## Summary

Mongrove can also run as a web application: a Node server, packaged as a container for
docker-compose or Kubernetes, serves the same interface to the browser and makes every
MongoDB connection itself. Users sign in with OAuth2 (simulated for now). Global admins
manage the connections and assign them to users, or to groups of users, with read or read
& write access.

## Problem

In many teams the desktop app is not the right tool:

- the databases are reachable only from inside a cluster or a private network;
- credentials must not be handed out to every developer's laptop;
- access must be granted and revoked centrally.

Today the only option is to give each person the connection string.

## User experience

### Signing in

- Opening the server's URL without a session redirects to the sign-in flow
  (`/auth/login`).
- With the **simulated provider** (the only one for now), the sign-in page lists the
  configured test users (with their groups) and also accepts a free `sub`, display name,
  email and a comma-separated **Groups** field. A banner says "Simulated sign-in — not for
  production".
- After sign-in the user lands on the usual Mongrove workspace.
- The top bar shows the user's name with a menu:
  - **Sign out**
  - **Administration** (admins only)

### What a normal user sees

- The explorer and the connection list show **only the connections assigned to them**.
  Each connection shows a **Read only** or **Read & write** label.
- Users cannot create, edit, duplicate or delete connections. They also cannot see
  connection details that reveal credentials: they get the name, environment, colour and
  host, but never passwords, keys or full URIs with secrets.
- With **read** access, every write is refused by the server, and the UI does not offer
  it. This covers "Unlock editing", document edits, paste, import, drops, `$out` and
  `$merge`. The connection's own "read-only by default" setting still applies on top for
  read & write users.
- With **read & write** access, everything the connection allows is available,
  including SmartShell (Phase 4).
- Settings (language, theme, accent, query defaults…) are per user and stored on the
  server.
- The tab session is per user and per browser tab. Recent tabs of a disconnected
  connection are per user.

### What a global admin sees

Admins see and use all connections with read & write access. **Administration** opens a
page with three sections.

1. **Connections**: the usual connection manager (create, edit, test, duplicate, delete,
   safety and appearance), stored on the server.
   - TLS certificate files and SSH keys are **uploaded** instead of picked from a local
     path.
   - Secrets are encrypted on the server.
2. **Access**:
   - **Users table.** It lists every `sub` that has signed in at least once, plus any
     `sub` an admin adds by hand before that user's first sign-in. Each row shows the
     `sub`, name and email, the user's **groups** as badges (accent: added in Mongrove;
     neutral: from sign-in; the tooltip says which), and last sign-in.
   - **Access matrix.** A **Groups** section on top and a **Users** section below, one
     row each, one column per connection. Each cell is **None**, **Read** or **Read &
     write**. Changes are saved immediately and apply live:
     - an open connection loses access immediately;
     - its tabs stay open and show "You no longer have access to this connection".
   - **Via a group.** A user cell shows the user's own (direct) level in the control.
     When the user's groups give more, the cell also says so in muted text, e.g.
     "Read (via dba)"; the direct control still allows raising it. The tooltip lists the
     direct level, each group's level and the effective one.
   - **Admins.** Admins are listed with an "Admin" label and cannot be edited here. They
     are defined by configuration (see below). Admin groups show "All connections, read &
     write" in the matrix.
3. **Groups** (see "Groups" below): the list of groups with member count and source
   badges, and the selected group's details and members.

### Groups

Access can be given to a group instead of to each user.

- **A group** is `{ id, name, description? }`. The id is a stable slug — lowercase
  letters, digits, `-`, `_` and `.`, at most 64 characters — and must match exactly the
  group names sent by the identity provider. It never changes; the name and description
  can.
- **Membership** is the union of two sources:
  - **from sign-in**: the `groups` claim of the user's sign-in (OAuth2 / OIDC; the mock
    provider takes it from `MONGROVE_MOCK_USERS` or the sign-in form). It is taken at
    sign-in, kept on the session and recorded on the known user, so admins can see it.
    Claim entries that are not valid group ids are ignored;
  - **local**: members an admin adds in Mongrove, stored in `access.json`.
- **Groups seen only at sign-in** (no admin created them) are listed as "From sign-in"
  with a **Create** button. They still count for `MONGROVE_ADMIN_GROUPS`; creating one
  applies its assignments to its claim members at once, without a new sign-in.
- **Effective access** to a connection is the highest of the user's own assignment and
  the assignments of every group the user belongs to. Admins still have read & write on
  everything.
- **Admin groups:** members of the groups in `MONGROVE_ADMIN_GROUPS`, from either source,
  are global admins in addition to `MONGROVE_ADMINS`. Unlike configured admins they can be
  edited (assigned, removed) like any user; their admin status follows their membership
  live.
- **The Groups tab** lists every group with its member count and badges ("From sign-in",
  "Admin group"). An admin can:
  - create a group (id, name, optional description), rename and describe it;
  - delete it, after a confirmation: its assignments and local memberships are removed
    (members from sign-in keep it in their claim; it then shows as "From sign-in" again);
  - add members by `sub`, searching the known users, and remove local members. Members
    from sign-in are shown read-only with a "From sign-in" badge.

### Differences from the desktop app

| Desktop | Server mode |
|---|---|
| Several windows, tab drag between windows | Browser tabs; "New window" opens a new browser tab; no tab drag between them |
| Native menu, Ctrl+, | Menu in the top bar; Ctrl+, still opens Settings |
| Local file paths (TLS, SSH keys) | Upload (admins only) |
| Update check | Off: the operator updates the image |
| MCP server | Not available in server mode (for now) |

## Behaviour details

### Authentication

- **OAuth2 / OIDC is the target.** Behind it sits an `AuthProvider` interface. Two
  providers are planned:
  - `mock`: implemented now.
  - `oidc`: authorization code + PKCE, later.
- **Mock provider:**
  - It is enabled only with `MONGROVE_AUTH=mock`. The server logs a warning at start and
    shows the banner described above.
  - Test users come from `MONGROVE_MOCK_USERS`, a JSON array of
    `{ "sub", "name", "email" }`. Free entry is also allowed.
  - It issues the same session as the real flow, so the rest of the server is identical.
- **Sessions:**
  - Server-side sessions with a random 256-bit id in the cookie `mongrove_sid`. The
    cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` when
    `MONGROVE_COOKIE_SECURE=true` (the default when `MONGROVE_PUBLIC_URL` is https).
  - Idle timeout 8 h, absolute 24 h.
  - Sign out destroys the session and closes its WebSocket.
- **Admins:** `MONGROVE_ADMINS` is a comma-separated list of `sub` values, and
  `MONGROVE_ADMIN_GROUPS` a comma-separated list of group ids. Both are read at start. A
  configured admin cannot be changed from the UI; the members of an admin group change
  with their groups (a local membership added by an admin, or the claim at the next
  sign-in).
- **Claim groups:** the groups of the latest sign-in replace the user's previous claim
  groups, for all their sessions (access is decided per user).

### Transport

- The renderer talks to the server through one **WebSocket** (`/api/ws`). Each message
  carries the same channel names, requests, `IpcResult` envelopes and events as the
  Electron IPC contract (`src/shared/ipc-contract.ts`). `src/shared/server-protocol.ts`
  defines the frames.
- **Upgrade checks:** the WebSocket upgrade requires a valid session cookie and an
  `Origin` equal to `MONGROVE_PUBLIC_URL`. Otherwise it gets 401 or 403.
- **Message limits:** messages over 16 MiB are refused. Every request is validated by the
  same validators as in Electron.
- **Events** go only to the sessions allowed to see them:
  - a connection's status goes only to users who have access to it;
  - settings changes go only to the same user.
- **Reconnects:** if the socket drops, the client reconnects with backoff and shows a
  "Reconnecting…" status. Running operations fail with a clear error.

### Authorization

- **Channel policies.** Every invoke channel has a policy in one exhaustive, typed table,
  so a new channel without a policy does not compile:
  - `public`: app info
  - `user`: settings, session, current user
  - `admin`: connection management, access management
  - `connection:read`: explorer, find, count, explain
  - `connection:write`: future write channels and SmartShell
- **Enforcement:** policies are enforced on the server before the handler runs. The UI
  hiding things is a convenience, not the protection.
- **Live re-evaluation:** every change that may alter someone's effective access —
  assignments, group memberships, group deletion, user removal, a new sign-in claim — is
  compared before and after for every known user. Each affected user's live sessions get
  their admin status and groups refreshed, then, in this order: the new connection list,
  the revocation of connections they lost (disconnect with `reason: 'accessRevoked'`,
  running operations cancelled) and `access:changed`. Sessions that gained access get the
  list and `access:changed` only. The renderer reloads the user and the connections on
  `access:changed`.
- **Filtered responses:** `connections.list` returns only assigned connections, without
  secrets. The admin channels return full configurations, still without secrets.
- **Read users and pipelines:** for read users, aggregation pipelines with `$out` or
  `$merge` are refused (when the aggregation editor exists).

### Connections on the server

- **Ownership:** connections are owned by the server, not by a user.
- **Shared client:** one `MongoClient` per connection is shared by all users and opened on
  first use.
- **Per-user state:** "connected" is per user — each user opens and closes connections for
  themselves. The shared client closes 5 minutes after its last user disconnects.
- **Ownership checks:** cursors and running operations belong to the session that started
  them. Cancel works only on your own operations.
- **Secrets:** they are encrypted with AES-256-GCM, using a key from `MONGROVE_SECRET_KEY`
  (32 bytes, base64). Without the key the server refuses to start. The key comes from a
  Kubernetes Secret or a compose env file.

### Configuration (environment variables)

| Variable | Meaning |
|---|---|
| `MONGROVE_PORT` | HTTP port (default 8080) |
| `MONGROVE_PUBLIC_URL` | External URL, used for Origin checks and cookies |
| `MONGROVE_DATA_DIR` | Data folder (default `/data`) |
| `MONGROVE_SECRET_KEY` | AES-256 key for connection secrets (required) |
| `MONGROVE_AUTH` | `mock` (only option for now) |
| `MONGROVE_MOCK_USERS` | JSON list of test users for the mock provider (`sub`, `name`, `email`, `groups`) |
| `MONGROVE_ADMINS` | Comma-separated admin `sub` values |
| `MONGROVE_ADMIN_GROUPS` | Comma-separated group ids whose members are admins (default empty) |
| `MONGROVE_COOKIE_SECURE` | `true` / `false` |
| `MONGROVE_TRUST_PROXY` | `true` when behind an ingress, to read `X-Forwarded-*` |

### Health

- `GET /healthz`: the process is up.
- `GET /readyz`: the data folder is readable and the secret key loaded.

### Limits

- One replica only for now. Sessions, cursors and running operations live in memory. The
  manifests set `replicas: 1` and the `Recreate` strategy.

## Translations

New keys:

- `auth`: sign-in page, mock banner, user menu, signed out, session expired
- `admin`: administration page, users, access matrix, levels None / Read / Read & write,
  add user, admin label; groups tab, group dialog, sources ("From sign-in"), "via" hints
- `auth`: the mock sign-in "Groups" field
- `connections`: access labels Read only / Read & write, "You no longer have access to
  this connection"
- `errors:auth.*`: `unauthenticated`, `forbidden`, `readOnlyAccess`, `sessionExpired`
- `common`: reconnecting

All keys are in English and Italian. `sub` values, user names and emails are shown as
they are.

## Safety

- **Writes:** read users can never write; the server refuses, not only the UI. Every
  existing confirmation (destructive operations, typed confirmation, read-only by default,
  warning bar) applies unchanged in server mode.
- **Secrets:** secrets never leave the server. Responses to non-admins carry no
  credentials, and neither does any response to admins: secrets are write-only, as in the
  desktop app. Logs never contain secrets or session ids.
- **Code execution:** SmartShell runs user code on the server for read & write users
  (Phase 4). It runs in an isolated worker with time and memory limits, and only against
  the user's own connections.
- **CSRF:** the WebSocket checks the Origin. The HTTP endpoints that change state (sign
  in, sign out, uploads) require POST with a same-origin check.
- **Security headers:** the same CSP as the desktop app, plus `X-Content-Type-Options`,
  `Referrer-Policy` and `frame-ancestors 'none'`.

## Data and compatibility

All data lives in the data folder (a persistent volume):

- `connections.json`, `secrets.json` (encrypted)
- `access.json`: known users (with the groups of their last sign-in), groups with their
  local members, and assignments. Version 2; a version 1 file (user-only assignments
  `{ sub, connectionId, access }`) is migrated on load to `{ subject: { kind: 'user', sub },
  connectionId, access }` and written as version 2 at the next change.
- `users/<sha256(sub)>/settings.json`, `users/<sha256(sub)>/session.json`

BSON travels as canonical EJSON, as over IPC.

The desktop app is unchanged. Exporting desktop connections to a server is a later
feature, building on the "Import/export connections" item.

## Implementation notes

- **Shared code:** `src/main/services/**` stays Electron-free and is shared by both
  runtimes. Electron-specific code stays in `src/main/index.ts`, `src/main/windows/` and
  the encryptor.
- **Server (`src/server/`):**
  - Node `http` plus `ws`, the static renderer build, the auth provider and sessions;
  - a `ServerRegistrar` implementing `IpcRegistrar` with the per-user context and policy
    checks;
  - per-user settings, session and connection-state services.
  - `InvokeEventLike` gains an optional `user` context.
- **Renderer (`src/renderer/src/platform/`):**
  - `window.api` comes from the preload in Electron, or is created by `createWebApi()`
    over the WebSocket in the browser. The same `MongroveApi` interface is used in both.
  - `AppInfo.mode` (`desktop` or `server`) and `AppInfo.user` drive the UI differences.
  - The WebSocket URL carries `?window=<key>`, a random key kept in `sessionStorage`, so
    the server can tell browser tabs apart (one tab session each) and keep it across a
    reload. A tab opened with "New window" gets a new key.
  - The client treats the session as ended on a `sessionEnded` frame, on an
    `errors:auth.unauthenticated` / `errors:auth.sessionExpired` result, on close code
    `4401`, or when a reconnect fails and `GET` of the current path answers with a redirect
    or 401. It shows a notice, then goes to `/auth/login?returnTo=<path>`.
  - Calls running when the socket drops fail with `errors:server.disconnected`; calls made
    while reconnecting wait for the new socket, and fail the same way once the client
    gives up (after 5 attempts it shows "offline" and keeps retrying every 30 s at most).
  - Sign out is a `POST` to `/auth/logout` from a hidden form.
  - Administration is a full-size dialog with three tabs, Access, Groups and Connections,
    opened from the user menu.
- **Build:** `npm run build:server` builds the server bundle and the web renderer;
  `npm run start:server` runs it.
- **Deployment files:**
  - a `Dockerfile` (multi-stage, non-root, `node:24-slim`);
  - `deploy/docker-compose.yml` with a demo MongoDB;
  - `deploy/k8s/`: Namespace, Deployment, Service, Ingress, PVC, Secret example and
    ConfigMap, applied with kustomize.

### Server implementation details

These complete the sections above; the renderer relies on them.

- **Sign-in redirect:** pages without a session redirect (302) to
  `/auth/login?returnTo=<path+query+hash>`. After sign-in the server redirects (303) to
  `returnTo` when it is a local path (starts with `/`, not `//`), otherwise to `/`.
  `POST /auth/logout` (no body, same-origin) redirects to `/auth/login`.
- **Browser tabs:** the socket URL may carry `?window=<key>`
  (`SERVER_WS_WINDOW_PARAM`), a random key the tab keeps in `sessionStorage`. The tab keeps
  its window session across reloads; a new tab takes over the most recently closed one, as
  the desktop app restores windows. `windows:open` is a no-op on the server and
  `windows:tabMoved` is refused.
- **Session end:** the server sends a `sessionEnded` frame and closes the socket with code
  4401. A frame arriving after expiry gets `errors:auth.sessionExpired`.
- **Policies:** besides public, user, admin and connection policies there is `denied`, for
  channels that never apply in server mode (`dialog:openFile`). `connections:disconnect`
  and `query:cancel` are `user`: they only touch the caller's own state and operations.
- **Files:** in server mode the TLS/SSH fields of a configuration must be `upload:<id>`
  refs to existing uploads; local server paths are refused.
- **Views for normal users** also omit the MongoDB user name, the SSH user name and the
  upload refs, and report every secret flag as false.
- **AppInfo:** `platform` is `web`; `systemLocale` is the first language of the browser's
  `Accept-Language`.
- **Kubernetes:** the manifests are in `deploy/k8s/base`, with the demo MongoDB servers as
  the optional component `deploy/k8s/demo` (`kubectl apply -k deploy/k8s/with-demo`).

## Tests

- **Unit tests** (against `mongodb-memory-server`):
  - the policy table is total;
  - each policy enforced, with a matrix of user, read, read & write and admin against
    every channel;
  - `connections.list` filtering and no secrets in any response;
  - event filtering;
  - session expiry;
  - WebSocket Origin and cookie checks;
  - the AES-GCM encryptor;
  - access store persistence and the migration of version 1 files;
  - live revocation;
  - groups: effective access (user against groups, highest wins, claim plus local
    membership, claim groups nobody created), policy enforcement through group-only
    access, admins through `MONGROVE_ADMIN_GROUPS` from a claim and from a local
    membership, live re-evaluation on membership, assignment, group deletion and user
    removal;
  - the mock provider's groups (configuration and sign-in form);
  - renderer: the matrix with "via group" hints, the admin store's optimistic group
    changes with rollback, and tabs kept open with the "no access" state on revocation.
- **End to end:**
  - the server is started against an in-memory MongoDB;
  - a browser signs in as an admin, creates a connection and assigns it with read access;
  - a second user signs in, sees only that connection, queries it, and is refused a
    write.

## Alternatives considered

- **HTTP REST per channel instead of a WebSocket.** It would need a second mechanism for
  events and for cancelling long operations. One WebSocket mirrors the IPC model one to one.
- **Per-user MongoDB credentials.** This would mean MongoDB users per person, which is
  much more to manage. Access is decided by Mongrove; the connection's MongoDB user should
  still have the least privileges needed.
- **Per-database assignments.** Possible later. The whole-connection level was chosen for
  simplicity.
- **Group membership from one source only.** Only the claim would make groups unusable
  without a configured provider; only local membership would duplicate what the provider
  already knows. The union serves both.

## Open questions

- Real OIDC provider settings (issuer, client, scopes) and the name of the groups claim.
- More than one replica: an external session store and sticky routing for WebSockets.
- MCP server in server mode.

## Changelog

- 2026-12-15 — first version (@manuxio)
- 2026-12-15 — server runtime, mock sign-in, access store, uploads and deployment files;
  added "Server implementation details" (@manuxio)
- 2026-12-15 — web renderer: window key, session-end detection, transport errors and the
  Administration dialog described in the implementation notes (@manuxio)
- 2026-12-15 — the browser renderer works over plain HTTP too: no secure-context-only APIs
  (`crypto.randomUUID`, `navigator.clipboard`), enforced by an ESLint rule (@manuxio)
- 2026-12-15 — groups: assignments to groups, membership from the sign-in claim and from
  local members, `MONGROVE_ADMIN_GROUPS`, live re-evaluation, Groups tab and "via group"
  hints; revoked connections keep their tabs open with the "no access" state (@manuxio)
