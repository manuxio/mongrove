# Architecture

## Stack

| Area | Choice |
|---|---|
| Application shell | Electron (latest stable) |
| Build / dev | electron-vite (Vite for main, preload, renderer) |
| Language | Strict TypeScript everywhere |
| UI | React + Tailwind CSS + Radix UI (`radix-ui`) components; Inter and JetBrains Mono bundled with `@fontsource-variable` |
| UI state | Zustand |
| Editor | Monaco Editor (`monaco-editor`, bundled ESM API with only the JavaScript tokenizer and the features used; SmartShell only, lazy chunk; editor worker via a Vite `?worker` import) |
| Tables / trees | TanStack Table + TanStack Virtual |
| Charts | Apache ECharts (`echarts`), imported modularly (line, bar, scatter, heatmap; canvas renderer on screen, SVG renderer for exports); Chart view only, lazy chunk |
| Database | official `mongodb` driver (Node) |
| Shell syntax parsing | `ejson-shell-parser` (mongodb-js) |
| BSON / EJSON | `bson` |
| SSH tunnel | `ssh2` |
| Shell | mongosh runtime (`@mongosh/shell-api`, `@mongosh/shell-evaluator`, `@mongosh/service-provider-node-driver`) in one worker process per SmartShell tab (Electron `utilityProcess`, `child_process.fork` in server mode); `@mongosh/autocomplete` |
| CSV | `csv-parse` / `csv-stringify` (streaming) |
| Excel / zip | own streaming `.xlsx` and zip writers (ZIP64); `yauzl` reads zip files to import |
| i18n | i18next + react-i18next (renderer) and i18next in main; ICU message format (`i18next-icu`) for plurals and variables; `Intl` for dates and numbers |
| Local persistence | JSON files in `app.getPath('userData')`; secrets via `safeStorage` |
| MCP | `@modelcontextprotocol/sdk` (TypeScript) + `zod`: an Electron-free core in `src/main/services/mcp/`; server mode serves it at `/mcp` (Streamable HTTP, OAuth 2.1 or personal tokens); desktop: Streamable HTTP on 127.0.0.1 with a bearer token, plus a stdio launcher (`out/main/mcp-bridge.js`, run by the app executable in Node mode) over a named pipe / Unix socket |
| Packaging | electron-builder (NSIS for Windows, dmg for macOS, AppImage/deb for Linux); unsigned for now (macOS ad-hoc); release workflow publishes a draft GitHub Release (`docs/releasing.md`) |
| Tests | Vitest (unit), Playwright for Electron (e2e), `mongodb-memory-server` |

## Processes

```
┌──────────────────────────── Renderer (React) ────────────────────────────┐
│ UI, tabs, editors, result views. NO access to Node or to the database.   │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ window.api.*  (contextBridge, typed)
┌───────────────┴──────────── Preload ─────────────────────────────────────┐
│ Exposes a minimal, typed API. contextIsolation: true, sandbox: true.     │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ ipcRenderer.invoke / events
┌───────────────┴──────────── Main (Node) ─────────────────────────────────┐
│ ConnectionManager  → MongoClient + SSH tunnel per connection             │
│ QueryService       → find, count, explain, document CRUD                 │
│ AggregationService → aggregate, per-stage preview                        │
│ ShellService       → one worker process (mongosh runtime) per shell tab  │
│ ImportExportService→ streaming jobs with progress and cancel             │
│ GridFSService      → listing, download, audio streaming                  │
│ McpService         → MCP server: tools, permissions, limits, audit       │
│ Storage            → connections, saved queries, history, settings       │
└──────────────────────────────────────────────────────────────────────────┘
```

## Folder structure (planned)

```
src/
  main/
    index.ts                 # window bootstrap, security
    i18n/                    # main-process i18n and app menu
    ipc/                     # one file per domain, registers the handlers
    windows/                 # WindowManager, single instance, window placement, start-up splash,
                             # title bar (hidden native title bar, caption-button overlay)
    services/
      connections/           # ConnectionManager, connection store, client options, SSH tunnel,
                             # known SSH host keys (known-hosts.json)
      secrets/               # SecretStore (safeStorage-encrypted secrets.json)
      explorer/              # databases, collections, GridFS buckets, indexes
      query/                 # find, count, explain, cancel
      documents/             # document CRUD, guarded replace, paste batches
      indexes/               # list with size and $indexStats usage, create, drop, hide
      users/                 # MongoDB users and custom roles (usersInfo, rolesInfo, create…)
      database-admin/        # create/rename/drop databases and collections, validation
      bulk/                  # updateMany/deleteMany with a write-free before/after preview
      server-status/         # serverStatus, $currentOp, killOp; profiler level and system.profile
      schema/                # $sample field paths and types for autocompletion; schema analysis
                             # (features/schema-analysis.md): streamed $sample, cancellable
      stats/                 # database and collection statistics (features/database-statistics.md)
      aggregation/           # pipelines: run, per-stage preview, count, explain, $out/$merge
      library/               # saved queries and pipelines, default queries
      shell/                 # ShellService, worker entry and runtime, read-only guard
      import-export/         # json, ndjson, csv, bson readers/writers, xlsx writer, zip writer/reader, JobManager
                             # (per-owner jobs, throttled progress, cancel), PathGrants
                             # (desktop: only paths chosen in native dialogs), FilePorts
                             # (features/import-export.md)
      gridfs/
      history/               # query history (history.json), limit, export/import
      mcp/                   # MCP core (features/mcp-server.md): tools, effective access,
                             # EJSON in/out with limits, guards, write service; ports for
                             # principal, MongoDB clients, confirmation and audit;
                             # desktop/: 127.0.0.1 HTTP server, stdio socket, client
                             # approval, pause, settings and token (safeStorage)
      settings/              # app settings (language, theme, …)
      updates/               # update check: GitHub Releases, semver, installer per system
      session/               # session.json: windows, tabs, recent tabs per connection
    storage/                 # JSON persistence + safeStorage
  preload/
    index.ts                 # contextBridge
  server/                    # server mode (features/server-mode.md), Node only, no Electron
    main.ts                  # entry: config from the environment, graceful shutdown
    app.ts                   # wires the services, per-user events, live revocation
    config.ts                # MONGROVE_* variables, validated at start
    http/                    # HTTP server, static web renderer, security headers
    ws/                      # WebSocket endpoint (/api/ws) and the socket hub (event routing)
    auth/                    # AuthProvider: OpenID Connect (openid-client, code + PKCE,
                             # groups claim settings), local accounts (local/: scrypt,
                             # TOTP, recovery codes, setup code) and mock provider;
                             # sign-in pages, sessions (in memory, or shared)
    policy/                  # CHANNEL_POLICY: one authorization policy per invoke channel
    ipc/                     # ServerRegistrar (IpcRegistrar) and the server-mode handlers
    access/                  # access.json: known users and assignments
    connections/             # shared MongoClients with per-user state, filtered views
    uploads/                 # encrypted TLS/SSH uploads (upload:<id> refs)
    transfers/               # import uploads / export downloads: per-user temp files with
                             # random names, size limit, 1 h TTL, HTTP routes
    secrets/                 # AES-256-GCM Encryptor
    users/                   # per-user settings, window sessions (browser tabs), recent tabs
    state/                   # where the state lives: the data folder, or a MongoDB database
                             # shared by several replicas (features/server-replicas.md)
    mcp/                     # /mcp endpoint (Streamable HTTP), admin switch, write
                             # confirmations in the browser, activity log, mcp:* channels
      auth/                  # OAuth 2.1 authorization server (sign-in delegated to the
                             # configured provider), personal
                             # access tokens, consent page; hashes only
  shared/
    types/                   # types shared by main and renderer (DTOs, IPC contract)
      settings.ts            # settings types
    ipc-contract.ts          # channel names + signatures
    bson-serialize.ts        # BSON ↔ EJSON serialisation for IPC
    connections/             # pure helpers: defaults, labels, URI parsing, validation, colours
    query/                   # shell-syntax parser and formatter, Query Code, pagination
    indexes/                 # index suggestion (Equality → Sort → Range) for COLLSCAN queries
    locales/
      languages.ts           # supported languages
      en/*.json              # English texts (base language), one file per area
      it/*.json              # Italian translations
  renderer/
    src/
      app/                   # layout, theme, shortcuts
      features/
        connections/
        explorer/            # side tree
        tabs/
        environment/         # workspace colour, warning bar
        query/
        results/             # tree view, table view, document editor
        documents/           # editing, copy, paste/ (PasteDialog, file drop)
        indexes/             # Indexes tab
        users/               # Users and roles tab (users, custom roles, dialogs)
        database-admin/      # tree menu items and dialogs for databases/collections
        bulk/                # bulk update/delete dialog
        server-status/       # server status tab (cards, SVG chart, current ops), profiler/ tab
        charts/              # Chart view of query and aggregation tabs (data shaping, ECharts)
        autocomplete/        # field-name completion and unknown-field warnings
        insights/            # Statistics tabs (stats/) and Schema tab (schema/), shared ECharts chunk
        palette/             # command palette (Ctrl+K)
        library/             # saved queries and pipelines
        aggregation/         # aggregation editor tab
        shell/
        import-export/
        gridfs/
        history/             # history panel, recent-queries menu, start page
        session/             # session restore, recent tabs on reconnect
        settings/            # Settings window
      components/ui/         # base components (Radix UI + Tailwind), see features/ui-consistency.md
      lib/
deploy/                      # server mode: docker-compose, Kubernetes (kustomize), Helm chart, README
Dockerfile                   # server-mode image (multi-stage, non-root)
vite.server.config.ts        # server bundle (npm run build:server → out/server)
vite.web.config.ts           # browser build of the renderer (→ out/web)
docs/mockups/                # UI mockups (PNG)
docs/reference/              # private reference material (local only, excluded from git)
```

## Key decisions

1. **All database access in the main process.** The renderer asks, main executes. Safer, and
   lets tabs share SSH tunnels and connection pools.
2. **BSON over IPC as canonical EJSON.** Electron's structured clone loses BSON types:
   values are always serialised as canonical EJSON (`bson` → `EJSON.serialize`) and rebuilt on
   the other side. Types are never lost (Long, Decimal128, Date, Binary/UUID…).
3. **Shell syntax in query fields.** User input is parsed with `ejson-shell-parser` in safe
   mode (no arbitrary code execution). The code shown in the "Query Code" tab uses the same
   formatter.
4. **Pagination with skip/limit** on the user's query; the total count runs separately with
   `countDocuments` and can be cancelled (it can be slow on large collections). A page is
   pulled in groups from an open cursor, up to a size chosen by the user
   (`features/progressive-results.md`).
5. **Long operations as jobs**: job ID, progress events over IPC, cancellation with
   `AbortSignal` / closing cursors. Import and export run in the `JobManager`
   (`jobs:*` channels and events), scoped to an owner: `local` on the desktop, the user in
   server mode. Files never cross IPC: the desktop reads/writes paths granted by native
   dialogs; server mode uploads over `POST /api/transfers/upload` and downloads finished
   exports from `GET /api/transfers/download/<token>`.
6. **SSH**: `ssh2` opens a local server on an ephemeral port (127.0.0.1) that forwards to the
   target; the MongoClient connects to that port. For replica sets over SSH, use
   `directConnection` to the chosen member, or one tunnel per member.
7. **Electron security**: `contextIsolation`, `sandbox`, `nodeIntegration: false`, strict CSP,
   no `remote`, IPC arguments validated in main.
   The start-up splash (`src/main/windows/splash.ts`) is a data-URL page with no preload, no
   JavaScript and a `default-src 'none'` CSP.
   `src/main/windows/web-security.ts` refuses every permission request and check in every
   session, except the clipboard (`clipboard-sanitized-write`, `clipboard-read`) for the app's
   own pages; no web contents may open windows (the app windows send `https` links to the
   system browser) or attach `<webview>`s.
   **Recommendation (not applied yet, no packaging hook exists):** flip Electron's fuses at
   packaging (`electronFuses` in `electron-builder.yml`): `EnableNodeOptionsEnvironmentVariable`
   and `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` and
   `OnlyLoadAppFromAsar` on, `EnableCookieEncryption` on. `RunAsNode` must stay on: the MCP
   stdio launcher runs the app in Node mode.
8. **i18n**: keys are grouped by area (`query.run`, `paste.idHandling.skip`); the files
   `src/shared/locales/<language>/<area>.json` are used by both main and renderer. A test
   compares every language with English and reports missing or extra keys; a lint rule
   forbids literal text in JSX components.
9. **MCP core shared by both runtimes**: the tools live in `src/main/services/mcp/`, free of
   Electron, and depend only on ports: who calls (`McpPrincipal`: effective access, the
   minimum of user access, the connection's MCP level and the token), how to reach MongoDB,
   where writes are confirmed and where calls are audited. Server mode plugs in its users,
   tokens, browser confirmations and activity log; the desktop app plugs in its own
   (`services/mcp/desktop/`: 127.0.0.1 transport, local socket for the stdio launcher,
   client approval, confirmation over IPC in the focused window, the query history as audit). Writes go
   directly through the driver in an MCP write service, separate from the document-editing
   service of the UI, because MCP writes have their own confirmation flow.
10. **One design system in the renderer**: colours, heights, radii and type sizes are tokens
    in `app/styles.css`; screens are built from the base components in `components/ui/`
    (Button, Field, Dialog, Badge, Toolbar, EmptyState, …) and never restyle them with
    colour overrides. The rules are in `features/ui-consistency.md`.
11. **GridFS media is streamed by URL, not over IPC** (`features/gridfs.md`): file bytes
    never cross IPC. The renderer asks for a short-lived capability link to one file
    (`gridfs:createLink`, a 32-byte random token mapped in main to connection, database,
    bucket and file id) and gives it to `<img>` / `<audio>` / `<video>`, which fetch it with
    Range requests (seeking). Desktop: a privileged `mongrove-media://` protocol
    (standard, secure, streaming) handled in main; the page CSP adds `mongrove-media:` to
    `img-src` and `media-src`. Server mode: `GET /api/gridfs/<token>`, bound to the user's
    session and re-checked against their access on every request; `media-src 'self'`.
    Range parsing and response headers are shared (`src/main/services/gridfs/media-http.ts`).
    Desktop downloads and uploads stream between disk and MongoDB in main (native dialogs,
    progress events); server mode uses download links and a one-time upload `POST` with a
    size limit.
12. **Distribution without auto-update** (`docs/releasing.md`, `features/update-check.md`):
    a `v*` tag builds the installers on the three systems in `.github/workflows/release.yml`
    and attaches them to a draft GitHub Release that a maintainer publishes. The app never
    downloads or installs updates (managed corporate machines forbid self-updating
    software): `UpdateService` (`services/updates/`) asks the GitHub Releases API with
    `net.fetch` (system proxy) at most once a day, and the UI only links to the installer.
    Desktop only; the `updates:*` channels are denied in server mode. No `electron-updater`.

### Two runtimes: desktop and server

Mongrove runs either as the Electron desktop app or as a Node web server for
docker-compose / Kubernetes (`features/server-mode.md`). The services in
`src/main/services/` are Electron-free and shared by both. The IPC contract
(`src/shared/ipc-contract.ts`) is the single API surface:

- In Electron it is carried by `ipcMain` / the preload.
- In server mode it is carried by one WebSocket (`src/shared/server-protocol.ts`). The
  renderer gets the same `MongroveApi` from `createWebApi()`.

In server mode every channel has an authorization policy (public, user, admin,
connection read, connection write). The policy is enforced on the server before the
handler runs.

### Server state: data folder or shared database

By default the server keeps its stores as JSON files in its data folder and sessions in
memory: one replica. With `MONGROVE_STATE_MONGODB_URI` the same stores live in a MongoDB
database shared by every replica (`src/server/state/`, `features/server-replicas.md`):

- Stores read a `DocumentStore` (files, or one record per file in the `documents`
  collection, value as JSON text); reads stay in memory and synchronous.
- Freshness by notification, not by TTL caches: a change stream (replica set) or polling of
  `updatedAt` (standalone) tells each replica which documents changed; it reloads them and
  emits the usual events. Writes are revision-checked; the access store, local accounts,
  MCP credentials and the MCP switch change under a cross-replica lock (a lease in
  `locks`) after taking the latest version.
- Sessions, rate-limit counters, the setup code and uploads have their own collections
  (TTL indexes where they expire).
- WebSockets, MongoClients, cursors, jobs and transfers stay per replica: the ingress pins
  browsers with an affinity cookie; after a failover the tab reconnects elsewhere and its
  open connections are reopened lazily.
