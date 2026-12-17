# Mongrove — Project specification

Desktop client for MongoDB, with the features listed here.
Cross-platform (Windows, macOS, Linux), built on Electron. Modern look, light and dark themes.

> Mongrove = Mongo + mangrove: a tree with tangled roots, like the tree of connections, databases and collections.

The UI mockups are in [`docs/mockups/`](docs/mockups/).

> This document describes the initial scope. Features added later, and those proposed by contributors, each have a file in [`features/`](features/README.md).

---

## 1. Connections

- Several connections open at the same time.
- Types: **standalone/direct** and **replica set**; also import from `mongodb://` and `mongodb+srv://` URIs.
- **Authentication**: username/password (SCRAM-SHA-1/256), configurable authSource.
- **TLS**: on/off, CA file, client certificate + key (with passphrase), "allow invalid certificates" / "allow invalid hostnames" options.
- **SSH tunnel**: host, port, user, authentication with password or private key (with passphrase).
- Connection manager: create, edit, duplicate, delete, test connection, organise in folders (optional).
- Credentials stored encrypted with Electron's `safeStorage`. Never in plain text on disk.
- Connection label in the tree: `Name IP:port [direct]` or `Name [replica set: rsName]`.

## 2. Side tree (Open connections)

- Search field across open connections (shortcut **Ctrl+F**).
- **aA** button for the tree's text size.
- Hierarchy:
  - Connection
    - **Server status** → server status tab (see §12)
    - **Users and roles** → users and roles tab (see §11)
    - Database
      - **Collections (N)** → each collection
        - **Indexes (N)** → list of indexes (name, keys, options: unique, sparse, TTL, partial)
        - **Collection history** → the collection's query history (see §7)
      - **GridFS Buckets (N)** → each bucket (detected from `<bucket>.files` / `<bucket>.chunks` pairs)
      - **System (N)** → `system.*` collections
- Expandable nodes use **+ / −** indicators (not arrows), both in the tree and in the results tree view.
- Nodes load lazily; refresh with F5 (when the focus is in the tree, it refreshes the selected node) or the context menu.
- Context menu: open collection, open SmartShell here, open aggregation editor, export, import, refresh, (copy name).
- Double-click on a collection → opens a query tab.

## 3. Tabs

- Multiple tabs of different kinds: collection query, SmartShell, aggregation editor, GridFS bucket.
- Closable, reorderable, with a drop-down list of tabs on the right.
- Several tabs on the same collection are allowed.
- Breadcrumb at the top: `Connection (host:port) › database › collection`.

## 4. Collection queries

### Toolbar
- **Run** (also Ctrl+Enter / F5) with a drop-down menu (e.g. "Run count").
  F5 acts on the focused area: with the focus in the side tree it refreshes the selected node (§2);
  elsewhere in a query or aggregation tab it runs. Ctrl+Enter always runs.
- **Load query** / **Save query**: queries saved in a local library, per collection or global.
- **Query history** (see §7).
- **Set default query**: query pre-filled when the collection is opened.
- **Open query in…** → SmartShell, Aggregation editor.

### Fields
- **Query**, **Projection**, **Sort**: expandable single-line editors with **shell syntax**
  (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, `/regex/i`, unquoted keys, etc.).
- **Skip**, **Limit**: numeric.
- Live validation with a clear error message.

### Result tabs
- **Result**
  - Views: **Tree** (Key / Value / Type) and **Table** (columns = top-level fields, expandable sub-documents).
  - Pagination: page size (10/20/50/100/200/500/1000), first/previous/next/last, refresh.
  - "Documents X to Y" counter (total count computed only on request).
  - Document toolbar:
    - read-only / edit mode lock
    - add document
    - edit document (shell-syntax JSON editor)
    - edit a value inline in the tree/table (with choice of BSON type)
    - view document (read-only JSON)
    - commit changes / discard changes
    - delete document(s) (with confirmation)
  - Copy value / copy document / copy key.
- **Query Code**: equivalent code in **MongoDB Shell syntax**
  (`db.getSiblingDB(...)`, `.find(...)`, `.projection(...)`, `.sort(...)`, `.skip(...)`, `.limit(...)`), with a **Copy code** button.
  The same query is also available as **Node.js**, **Python** and **PHP** code for the official
  drivers, chosen with a language selector (see [`features/query-code-languages.md`](features/query-code-languages.md)).
- **Explain**: output of `explain("executionStats")` shown as a tree/JSON, with a summary
  (index used, documents examined, documents returned, time).

## 5. Aggregation editor

- Selectors at the top: connection › database › collection.
- Toolbar: Run, Load/Save pipeline, Query history, Copy / Paste pipeline (shell/JSON format).
- **Pipeline** panel on the left:
  - list of stages "Stage N: $operator" with a **checkbox** to enable/disable each stage;
  - **Add stage** (menu of operators), delete, move up/down (drag & drop).
- Stage panel on the right:
  - **Operator** menu ($match, $project, $group, $sort, $limit, $skip, $unwind, $lookup, $addFields/$set, $unset, $count, $facet, $bucket, $sortByCount, $replaceRoot, $sample, $out, $merge, …);
  - **Rename stage**;
  - Monaco editor with a template pre-filled for the operator.
- **Per-stage preview**: input and output of the selected stage (first N documents, configurable).
- Overall result with the same views as §4 (tree, table).
- **Query Code** (pipeline in shell syntax) and **Explain** tabs.
- `$out` / `$merge` run only after explicit confirmation.

## 6. SmartShell

- MongoDB shell built on the official **mongosh** runtime (`@mongosh/browser-runtime-electron`).
- Monaco editor with autocompletion (shell commands, database/collection names, fields) and command history.
- Run the whole script, the selection or the current line.
- Output: text + results browsable with the tree/table views.
- Tab title: `SmartShell: <connection>`.

## 7. Query history

The history is a core feature: it must always be within reach, from several places.

### What is recorded
- Every query (find, count), aggregation pipeline, SmartShell command, bulk change and export run, **including those that failed**.
- For each entry: date/time, connection (with environment), database, collection, type, full text (query, projection, sort, skip, limit / pipeline / script), duration, number of results, outcome or error message.
- Shared by all windows and kept between sessions; configurable limit.

### Where it opens from
- **Query history button** in the toolbars of the query tab, the aggregation editor and SmartShell: opens already filtered on the tab's context.
- **Query field**: a clock / arrow icon opens a menu with the latest queries on that collection; **Alt+↑ / Alt+↓** step through the history directly in the fields.
- **SmartShell**: ↑ / ↓ to recall commands, **Ctrl+R** to search the history.
- **Tree**: a **Collection history** node for each collection; a "Show history" context-menu item on databases and connections too.
- **Docked side panel** (icon in the side bar, shortcut **Ctrl+H**): stays open next to your work and follows the active tab.
- **Command palette** (Ctrl+K): searches the history together with commands and collections.
- **Start page** of a newly opened connection: latest queries run on that connection.

### What you can do
- Scope: **collection · database · connection · all**.
- Text search; filters by type, outcome (successful / errors), duration (e.g. slower than 1 s), date, environment.
- Reopen in the current tab or in a new tab (also on another connection, e.g. re-run on test a query seen in production).
- Copy, save to saved queries (star), add a note, delete the entry, clear all (with confirmation).
- Export / import the history as JSON.

## 8. Import / Export

Scope: single collection, several collections, whole database.

| Format | Export | Import | Notes |
|---|---|---|---|
| JSON array | ✔ | ✔ | Extended JSON (relaxed or canonical) |
| JSON Lines / NDJSON | ✔ | ✔ | one document per line |
| CSV | ✔ | ✔ | choice of fields, delimiter, header row, flattening of sub-documents |
| BSON (mongodump compatible) | ✔ | ✔ | `.bson` + `.metadata.json` (indexes), optional gzip |
| Excel (`.xlsx`) | ✔ | — | typed cells (numbers, booleans, dates), header row, a new sheet past Excel's row limit |

Every export format can be compressed with gzip or put in a zip file; imports read gzipped
files and a file inside a zip.

- Export: optional query/projection, field selection, preview.
- **Every result view can be exported** (query tab, aggregation editor, SmartShell output) in all the export formats above: the whole result is streamed again from the server with the same query or pipeline and options, not only the page on screen; "export this page only" is also offered.
- Import: insert / upsert / drop-and-insert modes, error handling (continue or stop), type mapping for CSV.
- Progress bar and cancel for long operations (streaming, never loading everything in memory).

## 9. GridFS

- Bucket tab: list of files with name, size, upload date, contentType, metadata; search and pagination.
- **Download** one or more files.
- Preview: images, text, **audio playback** (e.g. wav/mp3 recordings) when Chromium supports the format.
- (Later, if needed) file upload and deletion.

## 10. General requirements

- Modern interface, light/dark theme, keyboard shortcuts.
- No destructive operation without confirmation.
- Long operations can be cancelled; the interface never freezes.
- BSON types handled without loss of information (ObjectId, Date, Long, Decimal128, Binary, UUID, Timestamp, MinKey/MaxKey, Regex).
- **Multilingual (i18n) from the start**:
  - initial languages: **English** (base language, used as fallback for missing translations) and **Italian**;
  - language chosen in Settings, with "System language" as default; changes apply immediately, without restart;
  - **no interface text written directly in code**: menus, dialogs, Mongrove's error messages, tooltips, accessible labels (`aria-label`), notifications and main-process texts (app menu, system dialogs) all go through the translation system;
  - plurals and variables handled by the message format (e.g. "1 document" / "5 documents");
  - dates, times, numbers and sizes formatted for the chosen language (`Intl`); document values in the data views keep their exact format (ISO 8601, numbers without separators), so data is never altered;
  - not translated: MongoDB operator and command names (`$match`, `find`), BSON type names, error messages returned by the server;
  - layouts that cope with texts longer than English (German, Italian) without cutting them;
  - adding a language = adding a translation file (see `CONTRIBUTING.md`).
- **All Markdown documentation (`*.md`) is written in English.**

## 11. Users and roles

- **Users and roles** node under each connection; opens in its own tab.
- List of users of all databases (or filtered by database): user, authentication database, roles (`role @ db`), SCRAM mechanisms.
- Search by user name or role.
- User detail: change password, mechanisms (SCRAM-SHA-256 / SHA-1), granted roles with revoke, grant new roles (role + database), custom data in shell syntax.
- Create and drop users (with explicit confirmation).
- **Custom roles** tab: list, create and edit custom roles (privileges on resources and actions, inherited roles).
- Commands used: `usersInfo`, `rolesInfo`, `createUser`, `updateUser`, `dropUser`, `grantRolesToUser`, `revokeRolesFromUser`, `createRole`, `updateRole`, `dropRole`.
- If the connected user lacks the required privileges, the section explains it instead of showing a raw error.

## 12. Server status

- **Server status** node under each connection; opens in its own tab.
- Header: MongoDB version, deployment type (standalone / replica set), storage engine, uptime, overall health.
- Configurable auto-refresh (5 s, 15 s, 30 s, paused) and manual refresh.
- Indicators: connections (current, available, active), operations per second, resident memory and WiredTiger cache, network traffic in/out.
- Chart of operations per second by type (query, insert, update, delete, getmore, command) over the last 15 minutes (computed from `opcounters` deltas).
- **Replica set members**: host, state (PRIMARY, SECONDARY, ARBITER, …), replication lag, ping, health (`replSetGetStatus`).
- **Current operations** (`currentOp`): op ID, type, namespace, duration, plan (COLLSCAN/IXSCAN), client and user; "only slower than N seconds" filter; **Kill** with confirmation (`killOp`).
- **Raw serverStatus** button to see the full output in the tree view.
- Database and collection sizes (`dbStats`, `collStats`) — later.

## 13. Environment protection and per-connection appearance

- Each connection has an **environment** (Production, Test, Development, none) and a **colour** chosen from a palette.
- **Workspace tint**: when on, and the active tab belongs to that connection, the backgrounds of the whole app (top bar, tree, panels) take a strong tint of the chosen colour, so the environment is recognisable at a glance. Text contrast must stay at least 4.5:1.
- **Warning bar**: can be turned on per connection; a solid bar in the connection's colour above the main area, with a button to unlock editing in the tab.
  - **Fully customisable** text per connection: a **title** (e.g. "PRODUCTION") and a free **message**.
  - Variables substituted at display time: `{connection}`, `{host}`, `{database}`, `{user}`, `{mode}` (read-only / editing unlocked). An unknown variable is shown as written.
  - Live preview in the connection dialog.
  - The text colour (white or black) is chosen automatically to keep contrast with the connection's colour.
- Environment label (e.g. PROD) on tabs, breadcrumb and tree; the tab's top border in the connection's colour.
- **Open read-only** as a per-connection default; unlock per tab.
- **Typed confirmation** (type the collection or database name) for delete, drop, import with drop and bulk changes on protected connections.
- Mockups: [`15-production-connection.png`](docs/mockups/15-production-connection.png), [`12-connection-manager.png`](docs/mockups/12-connection-manager.png).

## 14. Indexes

- List with keys, options (unique, sparse, TTL, partial, hidden), size and **usage** (`$indexStats`).
- Create (with a preview of the command), drop with confirmation, hide / unhide.
- From server status and Explain: suggestion to create an index when a query does a COLLSCAN.

## 15. Databases and collections

- Create, rename and drop databases and collections (with typed confirmation on protected connections).
- Capped collections, views (`create` with `viewOn` and a pipeline), validation rules (`collMod`).

## 16. Replica set reads and query control

- **Read preference** per connection, overridable per tab (primary, primaryPreferred, secondary, secondaryPreferred, nearest).
- Query **timeout** (`maxTimeMS`), default in Settings and changeable per tab.
- **Stop** button to interrupt the running query in the tab (closing the cursor / `killOp`).

## 17. Bulk changes

- Update and delete by query (`updateMany` / `deleteMany`) from the collection tab.
- Before confirming: count of affected documents and a before/after preview of a few documents.

## 18. Field autocompletion

- In the Query, Projection and Sort fields and in the aggregation editor: suggestions of field names (nested too) and their types, taken from a sample of documents (`$sample`), cached per collection.
- Warning when a field used in the query does not appear in the sample (e.g. `customerID` vs `customerId`).

## 19. Profiler and slow queries

- Turn the profiler on/off per database (level and threshold in ms).
- `system.profile` view: slow queries with duration, plan, documents examined, open in the collection tab.

## 20. Connection import and export

- **Import from Studio 3T**: reads Studio 3T's configuration (the user's `.3T` folder) to import name, host, replica set, authentication, TLS and SSH. Passwords may not be recoverable: in that case they are asked for on first connection.
- Import from a list of connection strings (`mongodb://`, `mongodb+srv://`), one per line.
- Export and import a Mongrove connections file (JSON) to move them to another computer or share them with a team: name, host, replica set, environment, colour, TLS and SSH.
- Passwords and passphrases are **not** exported: they are asked for on first connection.

## 21. Additional screens (mockups available)

Document editor with BSON type choice per field, query history panel, connection manager, settings, error and waiting states (connection lost, insufficient privileges, query running, no results with a hint about the field name).

## 22. Windows and instance

- **Single instance**: starting Mongrove a second time opens a new window of the running instance (`app.requestSingleInstanceLock`), not a second process.
- **Several windows**, each with its own tabs; connections, SSH tunnels, history, saved queries and settings are shared between windows.
- **Tabs can be dragged** between windows; dragging a tab out of a window creates a new one.
- Tint and warning bar (§13) apply per window, based on the active tab.
- **Session restore**: open windows, tabs, queries, pipelines and scripts are saved continuously and restored on reopening (also after an unexpected exit).
- (Future, optional) start with a separate data folder from the command line to get an independent instance.

## 23. Copying and pasting documents

### Copy
- Copy one or more selected documents (Ctrl+C) from the tree, table and JSON views, the document editor, and SmartShell and aggregation results.
- The system clipboard receives text any program can read; several documents are separated by a blank line.
- Text format chosen in Settings (default: shell syntax): shell syntax (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, `NumberDecimal("…")`), Extended JSON relaxed, Extended JSON canonical.
- At the same time Mongrove keeps an internal copy with the **exact BSON types**: pasting inside Mongrove loses nothing (Int32 vs Int64 vs Double, Decimal128, Binary, UUID…), also across connections (e.g. from production to test).
- Context menu: copy document, copy documents as JSON array, copy value, copy key, copy field path (`caller.number`), copy `_id`, copy as CSV row.

### Paste
- Ctrl+V (or the context menu) on a collection tab, its results or the collection node in the tree inserts the documents into that collection.
- Accepts text from **any source** (Mongrove, mongosh, other MongoDB clients, a text editor, a .txt file):
  - a single document;
  - a **JSON array** of documents;
  - **several documents separated by spaces, new lines and/or commas** (mixed too);
  - one document per line (JSON Lines / mongoexport output);
  - shell syntax (`ObjectId()`, `ISODate()`, `new Date()`, `NumberLong()`, `NumberInt()`, `NumberDecimal()`, `UUID()`, `BinData()`, `Timestamp()`, `/regex/flags`), unquoted keys, single-quoted strings, trailing commas, `//` comments;
  - Extended JSON relaxed and canonical (`{"$oid": …}`, `{"$date": …}`, `{"$numberLong": …}`…).
- Parsing never executes code (no `eval`).
- Before inserting, the **paste preview** opens:
  - target collection (with environment label) and number of documents recognised;
  - list of recognised documents, each expandable;
  - errors with line and column in the original text; the text can be fixed in the preview, or only the valid documents pasted;
  - `_id` handling: keep (error on duplicates), **generate new `_id`s**, replace existing documents, skip those already present;
  - numeric types: keep as in the text / convert integers to Int32 or Int64.
- Respects read-only mode and typed confirmation on protected connections (§13).
- Large pastes are written in batches (`insertMany` / `bulkWrite` with `ordered: false`), with progress, cancel and a final summary (inserted, skipped, errors).
- In the document editor: pasting a JSON object adds/replaces the matching fields (with changes highlighted).
- Dropping a `.json` / `.txt` file on a collection is the same as pasting its content (same preview).

Full specification: [`features/paste-documents.md`](features/paste-documents.md).

## 24. MCP server

Mongrove exposes an **MCP (Model Context Protocol)** server that lets AI assistants and other MCP clients explore and query MongoDB through the saved connections, with the same protections as the app: connections hidden by default and enabled one by one (read, or read and write), with a choice of exposed databases for each (all, or a selection), user confirmation for every write, limits on results, no credentials ever exposed, and every call recorded in the history.

Full specification: [`features/mcp-server.md`](features/mcp-server.md).

## 25. Statistics and schema analysis

A **Statistics** tab for a database or a collection shows sizes, document counts, index sizes,
compression, capped and validation settings, read only when the tab opens or on Refresh.
A **Schema** tab analyses a random sample of a collection (optionally filtered by the current
query) and shows every field path with its presence, BSON types, value ranges, histograms,
most frequent values and distinct counts; it runs only when the user clicks Analyze.

Full specifications: [`features/database-statistics.md`](features/database-statistics.md) and
[`features/schema-analysis.md`](features/schema-analysis.md).

## Out of scope (for now)

Visual query builder, SQL queries, collection compare/sync, scheduled tasks.
