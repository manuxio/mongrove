# Roadmap

Each phase ends with an app that starts and has been tried against a real MongoDB.

## Phase 0 — Setup
- [x] Scaffold electron-vite + React + TypeScript + Tailwind
- [x] Lint (ESLint + Prettier), Vitest, folder structure as in ARCHITECTURE.md
- [x] Typed IPC contract and EJSON serialisation
- [x] Light/dark theme, base layout (sidebar + tab area)
- [x] i18n: i18next in renderer and main, en + it files, language selector, missing-key check in CI
- [x] electron-builder configured (Windows as first target)

## Phase 1 — Exploring and querying
- [x] Connection manager (direct, replica set, URI, auth)
- [x] TLS (CA, client certificate, "invalid" options)
- [x] SSH tunnel (password and private key)
- [x] SSH host key verification (known hosts, trust on first use; features/ssh-host-keys.md)
- [x] Saved connections with encrypted credentials
- [x] Connection management (list, groups, duplicate, delete)
- [x] Environment and colour per connection, workspace tint and warning bar (per window, from the active tab)
- [x] Open read-only and unlock per tab
- [x] Read preference (per connection, overridable per tab) and query timeout, Stop button
- [x] Tree: databases, Collections (N), GridFS Buckets (N), System (N), Indexes (N)
- [x] Tree search (Ctrl+F) and aA button
- [x] Multiple tabs + breadcrumb
- [x] Single instance, several windows, tabs draggable between windows
- [x] Session restore
- [x] Tabs of a disconnected connection remembered and offered again on reconnect
- [x] Query / Projection / Sort / Skip / Limit fields with shell syntax
- [x] Results: tree view and table view, pagination, counter
- [x] Query Code tab (shell) with Copy code
- [x] Explain tab

## Phase 1b — Server mode (Docker / Kubernetes)
See `features/server-mode.md`.
- [x] Shared contract: users, access levels, admin channels, WebSocket protocol
- [x] Server runtime: HTTP + WebSocket, static renderer, per-user context, channel policies
- [x] Simulated OAuth2 sign-in, sessions, admins from configuration
- [x] Connections owned by the server, AES-GCM secrets, uploads for TLS/SSH files
- [x] Access store: known users, assignments (read / read & write), live revocation
- [x] Web renderer: WebSocket `MongroveApi`, sign-in redirect, user menu, reconnecting state
- [x] Administration page: connections and access matrix
- [x] Dockerfile, docker-compose with demo MongoDB, Kubernetes manifests (kustomize)
- [x] Helm chart for production, published to GHCR as an OCI artifact (see `features/helm-chart.md`)
- [x] Helm chart: Gateway API HTTPRoute and OpenShift Route, Secret created by the chart; Entra ID sign-in guide (`deploy/entra-id.md`)
- [x] Groups: assignments per group, admin groups, membership from sign-in and local
- [x] Group provider names: claim values (any strings) mapped to groups, "From sign-in"
  values linked or turned into groups, last sign-in details
- [x] MCP in server mode: `/mcp` endpoint, OAuth 2.1 (built-in authorization server for the mock provider), personal access tokens, confirmation in the browser (see `features/mcp-server.md`)
- [x] Real OIDC provider (authorization code + PKCE), with the group-claim settings
  (`MONGROVE_OIDC_GROUPS_*`: claim location, formats, normalisation) of
  `features/server-mode.md`, "Groups from an OpenID Connect provider"
- [x] Local sign-in (`MONGROVE_AUTH=local`): accounts with password and TOTP, first
  administrator setup code, admin-managed users (see `features/local-auth.md`)

## Phase 2 — Editing and productivity
- [x] Read-only / edit mode (lock)
- [x] Add, edit (JSON), inline edit with BSON type, delete documents
- [x] Commit / discard pending changes
- [x] Copy documents (text + internal copy with exact BSON types)
- [x] Tolerant paste parser (arrays, documents separated by spaces/commas, shell, EJSON) with tests
- [x] Paste preview with `_id` handling and batched inserts
- [x] Paste by dropping .json/.txt files
- [x] Paste into the document editor (adds/replaces fields, changes highlighted)
- [x] Typed confirmation (collection or database name) for destructive operations on protected connections
- [x] Load / Save query, Set default query
- [x] History log (queries, pipelines, shell, errors) shared between windows
- [x] History: docked side panel (Ctrl+H), toolbar buttons, Collection history node
- [x] History in the Query field (recent-queries menu, Alt+↑/↓)
- [x] History: collection/database/connection/all scopes, filters, reopen on another connection, notes, export
- [x] History: start page of a newly opened connection with its latest queries
- [x] Command palette (Ctrl+K): search commands, collections and history
- [x] Indexes: list with usage, create, drop, hide
- [x] Create / rename / drop databases and collections, capped collections, views, validation
- [x] Bulk changes with preview and typed confirmation
- [x] Field name autocompletion

## Phase 3 — Aggregation editor
- [x] Stage list with checkboxes, add/rename/delete/reorder
- [x] Per-stage editor with operator templates
- [x] Per-stage input/output preview
- [x] Load/Save pipeline, Copy/Paste, history
- [x] Query Code and Explain for the pipeline
- [x] "Open query in… → Aggregation editor" from the query tab

## Phase 4 — SmartShell
- [x] mongosh runtime integration per tab
- [x] Autocompletion in Monaco
- [x] History in SmartShell (↑/↓, Ctrl+R)
- [x] Run all / selection / line, text output + tree/table views
- [x] "Open query in… → SmartShell"

## Phase 5 — Import/Export and GridFS
- [x] Export JSON / NDJSON / CSV / BSON (collection, several collections, database)
- [x] Export results from every result view (query, aggregation, SmartShell) in the same formats
- [x] Import JSON / NDJSON / CSV / BSON with insert/upsert/drop modes
- [x] Excel (.xlsx) export
- [x] Compression choice (none / gzip / zip) for exports, ZIP64, import from a zip file
- [x] Jobs with progress and cancel
- [x] GridFS tab: list, search, download, preview and audio playback

## Phase 5b — Users and server status
- [x] Users and roles tab: list, filter, user detail
- [x] Create / edit / drop users, grant and revoke roles
- [x] Custom roles
- [x] Server status tab: header, indicators, auto-refresh
- [x] Operations/s chart, replica set members
- [x] Current operations with filter and Kill
- [x] Index suggestion when a query does a COLLSCAN (from Explain and server status)
- [x] Profiler and slow query view
- [x] Import connections from Studio 3T
- [x] Import/export connections (list of URIs, JSON file without secrets)

## Phase 5c — MCP server
- [x] MCP server in main (Streamable HTTP on 127.0.0.1 with token) and stdio launcher
- [x] MCP settings page: on/off, ready-made client configurations, limits
- [x] Access per connection (hidden / read / read and write) with production rules
- [x] Exposed databases per connection: all / selection (admin, local, config excluded by default)
- [x] Read tools, write tools with confirmation, schema resource
- [x] New-client approval, pause, activity in the history
- [x] Tests: permission matrix, limits, no secrets in results

## Phase 6 — Polish and distribution
- [x] Settings window: language, theme, accent colour, text size, query defaults, reconnect behaviour
- [x] Settings still to add: history limit, fonts, density, copy format
- [x] UI consistency: design tokens, base components and bundled fonts (see features/ui-consistency.md)
- [x] Error and waiting states (connection lost, insufficient privileges, query running, no results with field-name hint)
- [x] Installers for Windows, macOS, Linux (see docs/releasing.md)
- [x] Release workflow: tag → build on the three systems → GitHub Release
- [x] Update check: notify when a new version exists and help download it, no automatic install (see features/update-check.md)
- [x] Frameless window: the TopBar is the title bar, OS window buttons drawn over it in the theme's colours, no visible application menu on Windows/Linux (shortcuts only) (see features/frameless-window.md)
- [x] Icon (a stylised mangrove, without MongoDB's leaf to avoid trademark issues), logo, splash screen and About credits (see features/branding.md)

## Phase 7 — Insights
- [x] Database and collection statistics tabs, read only on open or Refresh (see features/database-statistics.md)
- [x] Schema analysis on a sample, cancellable, with histograms and JSON export (see features/schema-analysis.md)
- [x] Visual explain: winning plan as stage cards, problems highlighted, rejected plans (see features/visual-explain.md)
- [x] Large results loaded in groups, with a question before downloading more (see features/progressive-results.md)
