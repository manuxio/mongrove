---
title: SmartShell
slug: smartshell
status: implemented
area: shell
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# SmartShell

## Summary

A MongoDB shell in a tab (PROJECT.md §6, mockup 07). It runs real mongosh code through the
official mongosh runtime, in an editor with autocompletion and history. Results open in the
tree / table / JSON views used by the rest of the app.

## Problem

Some work does not fit the query tab or the aggregation editor:

- scripts with variables and loops;
- admin commands (`db.runCommand`, `rs.status()`, `db.currentOp()`);
- several operations in a row;
- code copied from documentation or from a colleague.

Today the user has to leave Mongrove for mongosh in a terminal. In that terminal the BSON
types, the connection's protections and the history are lost.

## User experience

### Opening

- Tree context menu on a connection, a database or a collection: **Open SmartShell here**.
  The shell starts on that database. From a collection, the editor is pre-filled with
  `db.getCollection("<name>").find({})`.
- Query tab and aggregation editor: **Open query in… → SmartShell**. It opens a new shell
  tab with the query or pipeline as mongosh code (the existing shell code generators).
- Command palette: "Open SmartShell" on the active connection.
- Tab title: `SmartShell: <connection>`. The tab carries the connection's environment badge
  and colour like every other tab.

### Layout (mockup 07)

1. **Toolbar**
   - Context selector `connection › database`. Changing the database runs `use <db>` in the
     session.
   - **Run all** (Ctrl+Enter), **Run selection** (enabled with a selection), **Run line**
     (Shift+Enter).
   - **Stop**, shown while a run is in progress.
   - **History**, **Save script ▾** (Save / Save as / Load).
   - On the right, the runtime version ("mongosh 2.x runtime") and a **Restart shell** item
     in a "…" menu.
2. **Editor**: Monaco in JavaScript mode, with mongosh syntax highlighting and
   autocompletion (below).
3. **Output panel**
   - A **Console** tab: everything printed, in order, as mongosh shows it (`print`,
     `printjson`, results of expressions, warnings, errors with their line).
   - One **Result N · *operation*** tab per document or cursor result of the run, with the
     same Tree / Table / JSON views, document count and duration as the query tab (results
     are read-only).
   - A cursor result shows its first batch, with **More** to fetch the next one (like `it`).
   - The panel is resizable against the editor, like the aggregation editor.

### Autocompletion

- mongosh's own autocompleter (in the shell process): shell commands (`show`, `use`), `db.`
  methods, collection names of the current database, cursor methods, query and stage
  operators. mongosh's internal members (`db._…`) are hidden unless an underscore is typed.
- Field names: inside the first argument of a find / aggregate / update… call on a known
  collection, from a sample of 50 documents taken by the shell process (2 s limit, cached
  for a minute). Nested paths (`address.city`) are offered inside quotes.
- The list shows the name being completed (`find`, `address`); accepting it completes the
  whole expression, as in mongosh. Ctrl+Space opens it; `.` opens it too.

### History

- Every run is recorded in the query history with type `shell`: the code that ran, the
  database, the duration and the outcome or error.
  - The database is the one the run started on.
  - The `use <db>` sent by the context selector is not recorded, and neither is **More**
    (`it`).
- **↑ / ↓** recall earlier commands only when the cursor is on the first / last line of the
  editor; elsewhere they move the cursor.
  - The list is this connection's shell runs, newest first, each code once.
  - Like a terminal, the text typed before the first ↑ is kept: ↓ past the newest entry
    brings it back. A run starts the navigation again from the newest entry.
  - A recalled entry replaces the editor text as one undoable edit.
- Like mongosh, code that handles passwords is not recorded: calls to `createUser`,
  `updateUser`, `changeUserPassword`, `auth`, `connect`, `Mongo`, and code with a `pwd` field.
  Connection strings with a password elsewhere in the code are recorded with `****` in place
  of the password.
- **Ctrl+R** opens a search over this connection's shell history; Enter puts the entry in
  the editor (undoable), Esc cancels. ↑ / ↓ choose an entry in the list.
- The History button opens the docked history panel filtered on the tab: it follows the
  tab, on the tab's connection, with the `shell` type chip on.
- In the history panel, a `shell` entry has **Open**: a new SmartShell tab on its
  connection and database with the code, not run. The connection is opened first when
  needed. Users without SmartShell (server mode) do not get the button.

### States

- **Starting**: shown while the shell process starts and connects.
- **Ready**: idle, waiting for a run.
- **Running**: Stop is shown and the editor stays editable.
- **Stopped by the user**.
- **Shell crashed**: the process died. The message offers **Restart shell**; the editor text
  is kept.
- **Connection lost**: the same states as the query tab.

## Behaviour details

- **Session state**: each tab has its own session. Variables, `use` and cursors survive
  between runs of the same tab until **Restart shell** or the tab is closed. Closing the tab
  ends the process.
- **Run scope**:
  - Run selection sends exactly the selected text.
  - Run line sends the line at the cursor.
  - Run all sends the whole editor.
  - The result of the last expression is shown like in mongosh.
- **Stop**:
  1. interrupts the runtime (the same as Ctrl+C in mongosh);
  2. kills the operations still running on the server. Every shell session connects with its
     own `appName` (`mongrove-shell-<id>`), so `$currentOp` finds them;
  3. kills the process if the runtime does not stop within 5 s. The session state is then
     lost, and the tab shows "Shell restarted".
- **Output limits**:
  - The console keeps the last 5,000 lines; older lines are dropped with a notice.
  - A single printed value is cut at 1 MB.
  - One run prints at most 10,000 values and 16 million characters of text. Past either limit,
    `print` (and `printjson`, `console.log`…) throws and the run fails with
    `errors:shell.outputLimit`. Main counts the same output on its side and, past the limits,
    stops forwarding it with the notice `shell:notice.outputLimit` (the worker is not
    trusted).
  - A result tab holds at most one batch (the page size from Settings) at a time.
- **Script limit**: the same text limit as the query fields.
- **Session restore and dragged tabs**: the editor text, the database and the output panel
  size are restored. The session state (variables) is not, and the tab says so on its first
  run.
- **Saved scripts**:
  - Stored in the saved-queries library as a new `scripts` list, with a name, an optional
    description and a scope (this connection / every connection).
  - **Save script ▾** has three items:
    - **Save** updates the script the editor was loaded from or last saved as; it asks
      for a name like Save as when there is none.
    - **Save as…** asks for a name, a description and the scope. Saving with the name of a
      script in the same scope (and, for "this connection", the same connection) replaces
      it.
    - **Load…** lists this connection's scripts, then the global ones, with a search and
      Delete (after a confirmation).
  - Load replaces the editor text after a confirmation when the editor is not empty. The
    replacement can be undone (Ctrl+Z).
  - The link between the tab and its script is kept in the tab snapshot.
  - In server mode, scripts are per user, like the rest of the library.

## Translations

New `shell` namespace (`src/shared/locales/{en,it}/shell.json`): toolbar, states, console
notices, confirmations, saved-scripts dialogs.

These stay untranslated:

- mongosh's own output and error messages, which come from the runtime in English, the
  same way server messages are kept;
- method names in the autocompletion;
- the runtime version.

## Safety

This is the only place where Mongrove runs code written by the user (CLAUDE.md). The rules:

1. **Isolation**
   - The runtime never runs in the main process or the renderer.
   - Each shell tab gets its own Node worker process, started by main:
     - desktop: Electron `utilityProcess`;
     - server mode: `child_process.fork`.
   - The process runs with a heap limit of 512 MB. Running out of memory ends the worker, which
     is started again (`shell:notice.restarted`).
   - Code generation from strings (`eval`, `new Function`) is disabled in the worker's own
     realm, so user code cannot reach the worker's `process` through
     `db.constructor.constructor("return process")()`. User code itself runs in a `node:vm`
     context, which the switch does not affect (`eval` inside the shell still works). The async
     rewriter's support code, which mongosh installs with `eval`, is installed through `vm`.
   - Desktop: an Electron utility process ignores Node's own flags in `execArgv` (checked with
     Electron 45: they appear in `process.execArgv` but have no effect), so both the heap limit
     and the code generation switch are passed as V8 flags (`--js-flags`). Server mode passes
     them as Node flags.
   - The worker cannot signal other processes: `process.kill` (and the internal `_kill`)
     throw, so code that got out of the runtime cannot kill the server, the app or the other
     workers.
   - Main validates every message of the worker (shape, types, sizes, known error codes) and
     drops the others.
   - A crash or an endless loop never freezes the app: Stop and Restart always work.
2. **No eval elsewhere**: the query fields, stages and options keep the safe shell parser.
   Code goes to the runtime only from the SmartShell editor, after an explicit Run.
3. **Destructive operations**
   - Before a run, the code is scanned for destructive calls:
     - `drop`, `dropDatabase`, `dropIndex`, `dropIndexes`, `renameCollection`;
     - `deleteOne`, `deleteMany`, `remove`, `findOneAndDelete`;
     - `updateMany`, `replaceOne`;
     - `$out`, `$merge`;
     - `db.runCommand` / `adminCommand` with `drop`, `delete`, `shutdown`.
   - The scan looks at tokens and skips comments and strings.
   - When one is found, a confirmation lists them and names the connection and the database.
   - On a protected connection (typed confirmation), the database name must be typed.
   - This is a best-effort check, not a guarantee: code built at run time can hide a call.
     The dialog says so, and the next rule is the real protection.
4. **Read-only lock on protected connections**
   - While the tab is read-only-locked (production connections, "editing locked"), the shell
     runs with a guard. Every write method and write command of the runtime's service
     provider is refused with "This connection is locked: unlock editing to write".
   - Reads work normally.
   - The guard sits in the service provider (the layer every mongosh call goes through), not
     in the code text, so code built at run time cannot get around it.
5. **Secrets**
   - The connection's credentials are handed to the worker in memory only, at start.
   - They are never written to disk or logs, and never shown in the console:
     `db.getMongo()` prints the URI without the password.
   - User code cannot reach the driver, read-only or not. The service provider wrapper
     (`read-only-guard.ts`) shows only the provider's methods and the few values shell-api
     reads (`platform`, `initialDb`, `bsonLibrary`, `baseCmdOptions`): no symbol keys, no
     underscore members, no prototype, no client options. `getRawClient()` returns only the
     TLS and API-version options shell-api reads, never the client; `getNewConnection()`
     returns a provider guarded the same way; client-side encryption objects are not reachable.
   - The driver objects that provider methods return (cursors, sessions, change streams, bulk
     operations…) are wrapped in shields (`driver-shield.ts`) that hide what leads to the
     `MongoClient`, its options or its connections (`client`, `topology`, `session`,
     `options`, `s`…), symbol keys, underscore members and the class; callbacks given to the
     driver (`withTransaction`) receive shields too. So the credentials cannot be read from
     the shell, and the raw driver cannot be used to get around the read-only guard.
   - SSH connections go through the tunnel that main already keeps.
6. **Server mode**
   - SmartShell runs user code on the server, so an admin decides who may use it.
   - Admin → Users and Admin → Groups gain a "SmartShell" permission:
     - nobody has it by default;
     - a user has it when it is granted to them or to one of their groups;
     - global admins always have it.
   - The permission is stored in `access.json` with the users and groups. Revoking it
     closes that user's open shells at once.
   - Without the permission, the SmartShell entries are hidden and the shell channels are
     refused.
   - The worker runs under Node's permission model (`--permission`): no file system access
     outside the runtime's own folder, no child processes, no worker threads, no native
     addons. mongosh's `require`, `load` and file helpers are removed.
   - The desktop worker cannot use the permission model: an Electron utility process does not
     apply Node's flags (see rule 1), and starting the worker as a plain Node process instead
     (`ELECTRON_RUN_AS_NODE`, where the flags do apply) was not adopted for now: the packaged
     app's code and modules live in the `asar` archive, and how the permission model's read
     allowlist treats paths inside it is not verified (follow-up). On the
     desktop the user runs code on their own computer with their own connection, as in a
     terminal; the mitigations are the disabled code generation, the shields of rule 5 and the
     process hardening of rule 1.
   - The shell channels also need access to the connection (the channel policy). A user
     with read-only access gets the read-only guard of rule 4, whatever the lock state.
   - Granting SmartShell asks the admin to confirm a warning, explicitly: "SmartShell runs
     code on the server. This user will be able to do on the databases whatever the
     connection's MongoDB user allows: Mongrove's access levels and locks are not a
     guarantee." (i18n keys in `en` and `it`).
   - **What actually limits a granted user.** Only the MongoDB user of the connection string
     limits a SmartShell user with certainty, not Mongrove's settings:
     - **Guaranteed**: the roles and privileges of the connection's MongoDB user, enforced
       by the MongoDB server.
     - **Best effort** (they hold for honest users, not against malicious code that escapes
       the runtime):
       - the access level assigned in Mongrove;
       - the read-only guard on protected connections (rule 4);
       - the confirmations of destructive calls (rule 3);
       - default timeouts and the other client settings;
       - any database or collection restriction applied by Mongrove.
     - **Why**: the code runs on the server with the connection's credentials, and Node's
       permission model is not a sandbox against malicious code.
     - The worker starts with a clean environment: none of the server's environment
       variables are passed on, in particular not `MONGROVE_SECRET_KEY`.
     - The worker may read only the app's code (`out/server`, `node_modules`): no other
       file reads, no writes, no child processes, no worker threads, no native addons. So
       it does not read the operating system's certificate store either: a server behind a
       private CA needs the CA file in the connection.
     - Node's permissions do not limit the network: where they would (Node 25 and later), the
       worker is started with `--allow-net`. In server mode the workers run in
       Mongrove's pod and share its network: they reach whatever the server reaches. The
       egress NetworkPolicy of `deploy/k8s/base/networkpolicy.yaml` blocks the cloud
       metadata ranges by default; operators should narrow it to their database CIDRs
       (`deploy/README.md`, "Network policies"). Strong isolation needs a separate
       container.
     - So, for connections reachable from SmartShell, use a MongoDB user with only the
       privileges needed (for example only the `read` role for a production database that
       must stay read-only); `deploy/README.md` says so too.
7. **Load**
   - The run can be stopped at any time.
   - There is no automatic timeout, as in mongosh: scripts may legitimately run long
     operations, and a timeout added behind the user's back would make the shell behave
     differently from mongosh. The connection's default `maxTimeMS` is not applied to shell
     operations, and the toolbar says so. Code can still set `maxTimeMS` itself.
   - **Exception: read-only-locked tabs.** When the read-only guard of rule 4 is active
     (a locked protected connection, or a server user with read-only access), every
     operation that accepts `maxTimeMS` gets a time limit of **120 s** by default, unless the
     code sets its own.
     - The guard adds it in the service provider, like the write refusal.
     - The limit is a setting (Settings → SmartShell → "Time limit on locked connections":
       30 s, 60 s, 120 s, 5 min, 10 min, none); default 120 s.
     - The toolbar shows the limit on locked tabs, and an operation stopped by it prints
       "Stopped by the time limit of locked connections (120 s)".
     - Like every Mongrove setting, it is best effort for a SmartShell user (rule 6).

## Data and compatibility

- BSON types: results travel to the renderer as canonical EJSON, like every other result.
  The console prints them in mongosh's format (`ObjectId('…')`, `ISODate('…')`).
- New tab kind `shell` in tab snapshots: `{ connectionId, database, text, outputSize }`.
- New library list `scripts`: `{ id, name, scope: 'connection' | 'global', connectionId,
  description, code, createdAt, updatedAt }`. Older library files load with an empty list.
  The script limit is the SmartShell's (`MAX_SHELL_CODE_LENGTH`).
- New invoke channel `library:saveScript` (policy `user`); scripts are deleted with
  `library:delete`.
- Shell tab snapshots also keep `scriptId`, the saved script the editor is linked to.
- History entries of failed runs: Mongrove's own errors keep their code; runtime errors get
  `errors:shell.runFailed` with the runtime's message (`MongoServerError: …`).
- History type `shell` already exists in `HISTORY_ENTRY_TYPES`.
- Server versions: whatever the bundled mongosh runtime supports (MongoDB 4.2+).

## Implementation notes

- **Dependencies**
  - The runtime is assembled from mongosh's own packages: `@mongosh/shell-api`
    (`ShellInstanceState`), `@mongosh/shell-evaluator`, `@mongosh/service-provider-node-driver`
    and `@mongosh/browser-runtime-core` (its autocompleter). The worker entry is ours.
  - The spike (2026-12-16) settled this: the service provider can be wrapped by the read-only
    guard, and building the runtime ourselves gives direct control of interrupt, batch size
    and prompts. `@mongosh/node-runtime-worker-thread` was dropped: it is much larger (~15 MB)
    and starts its own thread and process handling, which the per-tab worker already does.
  - `@mongosh/autocomplete`.
  - `monaco-editor`, bundled (never loaded from a CDN), with only the editor features and the
    JavaScript tokenizer the shell uses; no TypeScript language service.
  - All are Apache-2.0 or MIT.
  - ARCHITECTURE.md named `@mongosh/browser-runtime-electron`, which evaluates in the calling
    process and breaks rule 1; it is updated with this change.
- **Main process**
  - `src/main/services/shell/`:
    - `ShellService`: sessions by tab id; start, evaluate, interrupt, restart, close;
    - the worker entry point;
    - the read-only service-provider guard;
    - the destructive-call scanner, shared with the renderer for the confirmation.
- **IPC**
  - Channels:
    - `shell:start`, `shell:evaluate`, `shell:more` (next batch of a cursor result);
    - `shell:interrupt`, `shell:restart`, `shell:close`;
    - `shell:complete` (autocompletion).
  - Event `shell:output`: console lines and result descriptors, streamed during a run.
  - Server policy: `read(byConnectionId)` for every channel, plus the SmartShell
    permission; writes are then limited by the read-only guard.
- **Renderer**
  - `src/renderer/src/features/shell/`: tab view, toolbar, Monaco editor wrapper, output
    panel (console and result tabs reusing the results views), Ctrl+R search, saved-scripts
    dialogs.
- **Monaco**
  - Loaded only by the SmartShell tab (lazy chunk), so other tabs do not pay its size.
  - Its workers are bundled files. The CSP gains `worker-src 'self'`, in both the desktop
    `index.html` and the server's headers.
  - The other editors keep the current lightweight `CodeEditor`.

## Tests

- **ShellService unit tests** (against `mongodb-memory-server`):
  - evaluation and session state;
  - BSON types in results;
  - interrupt of an endless loop and of a slow server operation;
  - restart after a crash;
  - the read-only guard refusing writes built at run time;
  - the driver and the credentials out of reach (a walk over every object reachable from the
    shell never meets the password), and raw driver writes refused while read-only;
  - the output limits of a run, in the worker and in main;
  - the time limit on locked tabs (default, overridden by the code, setting "none");
  - output limits.
- **Destructive-call scanner**: calls found, and ignored in comments and strings.
- **Server mode**:
  - the SmartShell permission (direct, through a group, admins) and the channel policy;
  - revoking the permission closes open shells;
  - the worker cannot read a file outside its folder;
  - code generation is disabled in the worker, and `process.kill` throws.
- **End-to-end**:
  - run, results in Tree/Table, Stop;
  - ↑ / ↓ and Ctrl+R;
  - Open query in → SmartShell;
  - the confirmation before a drop on a protected connection.

## Alternatives considered

- **Running the runtime in the main process** (`@mongosh/browser-runtime-electron`): simpler,
  but an endless loop or a huge result freezes every window, and in server mode user code
  shares the server process.
- **A terminal running the real mongosh binary**: the BSON types are lost (text only), there
  are no tree/table views and no read-only guard, and the binary must be shipped for every
  platform.
- **Extending the current `CodeEditor` instead of Monaco**: smaller, but autocompletion with
  signatures, multi-cursor and a JavaScript-aware editor would be rebuilt by hand. Monaco is
  already the planned editor (ARCHITECTURE.md).

## Open questions

None.

## Follow-ups

- On the assignment page, flag the connections whose MongoDB user has more privileges than
  the access level assigned in Mongrove (through `connectionStatus` with
  `showPrivileges: true`).
- Desktop: try the worker as a plain Node process (`ELECTRON_RUN_AS_NODE`) with Node's
  permission model, once its behaviour with the `asar` archive is checked on packaged builds.

## Decisions

- 2026-12-16:
  - Server mode: an admin grants SmartShell to users or groups (rule 6).
  - `updateMany` and `replaceOne` ask for confirmation like deletes and drops.
  - Saved scripts are part of this phase.
  - No automatic `maxTimeMS` (rule 7).
  - A granted user is limited with certainty only by the connection's MongoDB user
    (rule 6); grants need an explicit confirmation.
  - Read-only-locked tabs apply a 120 s time limit by default (rule 7).

## Changelog

- 2026-12-16 — first version, proposed (@manuxio)
- 2026-12-16 — decisions on server access, confirmations, saved scripts and `maxTimeMS`
- 2026-12-16 — rule 6: what limits a granted user, clean worker environment, grant
  warning; follow-up on privilege mismatch
- 2026-12-16 — 120 s default time limit on read-only-locked tabs; no open questions left
- 2026-12-16 — runtime built from mongosh packages in our own worker process (spike result)
- 2026-12-16 — backend implemented: worker process, read-only guard, IPC, server wiring (admins only until per-user grants)
- 2026-12-16 — SmartShell tab: tab kind `shell` (snapshots, restore, drag), toolbar, console and
  result tabs (Tree / Table / JSON, More), Stop / Restart, destructive-call confirmation, read-only
  lock and time limit, entry points (tree, Open query in…, aggregation Open in…, palette, top bar)
- 2026-12-16 — autocompletion: mongosh completions in the editor and field names from a sample
- 2026-12-16 — history (runs recorded as `shell`, ↑ / ↓ with the draft kept, Ctrl+R search,
  History button, reopening from the history panel), saved scripts (Save / Save as / Load),
  per-user SmartShell permission in server mode (Admin → Users and Groups, `access.json`
  version 4, shell channels need the permission); implemented
- 2026-12-17 — the editor's context menu follows the app theme (it had no background and black
  text: Monaco's colour variables do not reach its shadow root) (@manuxio)
- 2026-12-17 — authentication mechanisms (features/auth-mechanisms.md): the worker gets an AWS access key or the OIDC browser token as data; identities of the computer (AWS environment, Kerberos, OIDC workload) are refused with `errors:shell.authMechanismUnsupported` (@manuxio)
- 2026-12-17 — rule 6: workers share the server pod's network; the egress NetworkPolicy in
  `deploy/k8s/base/` limits it (@manuxio)
- 2026-12-17 — security hardening: user code can no longer reach the driver or the credentials
  (provider wrapper allowlist, shields on driver objects, `getRawClient()` stub); code
  generation from strings disabled in the worker; the desktop heap limit now applies (it was
  ignored by the utility process); `process.kill` disabled in the worker; output limits per
  run; worker messages validated in main; history skips code that handles passwords; why the
  desktop worker has no Node permission model (rules 1, 5, 6) (@manuxio)
- 2026-12-23 — server mode: SmartShell starts again on the image's Node 26, whose permission
  model denies the network without `--allow-net`; the tab shows why a shell could not start and
  the server logs it (`[shell] cannot start…`); CI runs the server tests on the image's Node
  version (@manuxio)
