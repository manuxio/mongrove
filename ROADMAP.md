# Roadmap

Each phase ends with an app that starts and has been tried against a real MongoDB.

## Phase 0 — Setup
- [ ] Scaffold electron-vite + React + TypeScript + Tailwind
- [ ] Lint (ESLint + Prettier), Vitest, folder structure as in ARCHITECTURE.md
- [ ] Typed IPC contract and EJSON serialisation
- [ ] Light/dark theme, base layout (sidebar + tab area)
- [ ] i18n: i18next in renderer and main, en + it files, language selector, missing-key check in CI
- [ ] electron-builder configured (Windows as first target)

## Phase 1 — Exploring and querying
- [ ] Connection manager (direct, replica set, URI, auth)
- [ ] TLS (CA, client certificate, "invalid" options)
- [ ] SSH tunnel (password and private key)
- [ ] Saved connections with encrypted credentials
- [ ] Connection management (list, groups, duplicate, delete)
- [ ] Environment and colour per connection, workspace tint, warning bar
- [ ] Open read-only and unlock per tab
- [ ] Read preference and query timeout, Stop button
- [ ] Tree: databases, Collections (N), GridFS Buckets (N), System (N), Indexes (N)
- [ ] Tree search (Ctrl+F) and aA button
- [ ] Multiple tabs + breadcrumb
- [ ] Single instance, several windows, tabs draggable between windows
- [ ] Session restore
- [ ] Query / Projection / Sort / Skip / Limit fields with shell syntax
- [ ] Results: tree view and table view, pagination, counter
- [ ] Query Code tab (shell) with Copy code
- [ ] Explain tab

## Phase 2 — Editing and productivity
- [ ] Read-only / edit mode (lock)
- [ ] Add, edit (JSON), inline edit with BSON type, delete documents
- [ ] Commit / discard pending changes
- [ ] Copy documents (text + internal copy with exact BSON types)
- [ ] Tolerant paste parser (arrays, documents separated by spaces/commas, shell, EJSON) with tests
- [ ] Paste preview with `_id` handling and batched inserts
- [ ] Paste by dropping .json/.txt files
- [ ] Load / Save query, Set default query
- [ ] History log (queries, pipelines, shell, errors) shared between windows
- [ ] History: docked side panel (Ctrl+H), toolbar buttons, Collection history node
- [ ] History in the Query field (recent-queries menu, Alt+↑/↓) and in SmartShell (↑/↓, Ctrl+R)
- [ ] History: collection/database/connection/all scopes, filters, reopen on another connection, notes, export
- [ ] Indexes: list with usage, create, drop, hide
- [ ] Create / rename / drop databases and collections, views, validation
- [ ] Bulk changes with preview and typed confirmation
- [ ] Field name autocompletion

## Phase 3 — Aggregation editor
- [ ] Stage list with checkboxes, add/rename/delete/reorder
- [ ] Per-stage editor with operator templates
- [ ] Per-stage input/output preview
- [ ] Load/Save pipeline, Copy/Paste, history
- [ ] Query Code and Explain for the pipeline
- [ ] "Open query in… → Aggregation editor" from the query tab

## Phase 4 — SmartShell
- [ ] mongosh runtime integration per tab
- [ ] Autocompletion in Monaco
- [ ] Run all / selection / line, text output + tree/table views
- [ ] "Open query in… → SmartShell"

## Phase 5 — Import/Export and GridFS
- [ ] Export JSON / NDJSON / CSV / BSON (collection, several collections, database)
- [ ] Import JSON / NDJSON / CSV / BSON with insert/upsert/drop modes
- [ ] Jobs with progress and cancel
- [ ] GridFS tab: list, search, download, preview and audio playback

## Phase 5b — Users and server status
- [ ] Users and roles tab: list, filter, user detail
- [ ] Create / edit / drop users, grant and revoke roles
- [ ] Custom roles
- [ ] Server status tab: header, indicators, auto-refresh
- [ ] Operations/s chart, replica set members
- [ ] Current operations with filter and Kill
- [ ] Profiler and slow query view
- [ ] Import connections from Studio 3T
- [ ] Import/export connections (list of URIs, JSON file without secrets)

## Phase 5c — MCP server
- [ ] MCP server in main (Streamable HTTP on 127.0.0.1 with token) and stdio launcher
- [ ] MCP settings page: on/off, ready-made client configurations, limits
- [ ] Access per connection (hidden / read / read and write) with production rules
- [ ] Exposed databases per connection: all / selection (admin, local, config excluded by default)
- [ ] Read tools, write tools with confirmation, schema resource
- [ ] New-client approval, pause, activity in the history
- [ ] Tests: permission matrix, limits, no secrets in results

## Phase 6 — Polish and distribution
- [ ] Settings (default page size, history limit, theme, fonts)
- [ ] Installers for Windows, macOS, Linux
- [ ] Icon (a stylised mangrove, without MongoDB's leaf to avoid trademark issues)
