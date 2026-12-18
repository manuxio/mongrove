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
  in place, and the actions New connection, Paste URI, Edit, Duplicate, Delete… and
  Connect. Double-click or Enter on a connection connects.
- **Safety and appearance** (detail pane) works on a draft: changes show at once in the
  pane's previews but are saved, and reach the workspace, only with **Save** (Ctrl/Cmd+S
  while the manager has focus). **Discard changes** goes back to the saved values; both are
  disabled while nothing changed, and an "Unsaved changes" mark shows when something did.
  Selecting another connection, closing the manager (Esc, ×, click outside), Connect,
  Edit…, Duplicate, New connection or Paste URI with unsaved changes first asks
  **Save** / **Discard** / **Cancel** (Connect after Save uses the saved values). A failed
  save shows its error in the pane and keeps the draft. Fields, in order:
  - *Environment* and *Connection colour*.
  - *In the workspace*: None / Line / Border / Tint (needs a colour; default None), how the
    colour shows while a tab of this connection is active. With Tint, a *Tint strength*
    slider (0–40 %, step 2, default 12 %).
  - *Show a warning bar above the workspace*, with title, message and *Bar colour*:
    *Same as environment* (default), *Same as connection colour* or a palette colour, each
    option showing the colour it resolves to, and a live preview of the bar.
  - *Preview*: a small mock window (top bar, warning bar, sidebar, tab strip with an active
    tab, content, status bar) in the current theme, drawn with the same tokens, markers and
    CSS as the real workspace, showing the whole result. When the tint is capped for
    readability, "Limited to N% to keep text readable" appears under it.
  - *Read-only by default*, *Typed confirmation*.
- **Connection dialog** (mockup 04): tabs General, Authentication, TLS, SSH tunnel, Advanced;
  *Test connection* shows the topology, replica set name and time, or a translated error.
- **Tree**: shows open connections only. The environment badge comes before the connection
  name so it stays visible in a narrow sidebar. *Collection history* is shown disabled until
  the history feature exists.
- **Tabs**: a new tab every time a collection is opened (several per collection allowed),
  reorderable by drag, closed with ×, middle-click or Ctrl+W; Ctrl+Tab / Ctrl+Shift+Tab
  cycle through them. A tab opened from the tree runs its query at once, with Sort
  `{ _id: -1 }` (newest documents first); restored or dragged tabs do not run by themselves.
- **Status bar**: on the right, a *Count documents* button for the active tab's collection;
  clicking it shows the number of documents (`estimatedDocumentCount`, from the collection's
  metadata). Never counted on its own (features/manual-count.md).
- **Warning bar**: under the tab strip, across the main area (it belongs to the active tab), in the colour chosen for it,
  with *Unlock editing in this tab* / *Lock editing*. Unlocking a tab of a production
  connection asks for confirmation. While the bar is shown, the *line* and *border*
  workspace colour styles are not drawn (the bar already marks the workspace); *tint* is.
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
  document is read to know whether a next page exists. The total is counted only
  when the user asks (*Count*, *Run count*) and can be cancelled (features/manual-count.md).
- **Stop** aborts the request in Mongrove and kills the server operation (found by its
  `comment`) when the user has the privilege.
- **Workspace colour** follows the active tab's connection (switching to a tab of another
  connection switches style); nothing shows when that connection has no colour or None:
  - *Line*: a 3 px line in the colour along the full width of the bottom of the top bar,
    drawn over its border (no layout change, no background change).
  - *Border*: a 2 px frame in the colour around the main area (tab strip and tab content),
    inside the window; a real border, so it never covers scrollbars.
  - *Tint*: one soft radial gradient from the window's top-left corner with ease-out stops
    (no hard edges), drawn as a single see-through layer over the whole window, chrome and
    tab content alike, so it is one gradient without seams; clicks go through it, and
    menus, dialogs and tooltips (outside the window's layout) stay neutral. The strength is
    the layer's opacity at its strongest point (the top-left corner), lowered per colour
    and theme so that every text, which the layer tints too, keeps at least 4.5:1 on the
    chrome and on the tab content (palette colours cap at 15–21 % in the light theme,
    19–25 % in the dark theme).
  - Tabs keep their top border in their connection colour in every style.
  - Implementation: `data-workspace-color` and `--tint`, `--tint-strength-light`,
    `--tint-strength-dark` on `<html>`; `app/styles.css` turns them into inherited
    variables read by the parts marked `data-workspace-part` (shell, top-bar, sidebar, main,
    tab-strip, status-bar); the tint layer is the shell's `::after`. The preview sets the
    same on its mock window.
- **Warning bar colour**: *Same as environment* uses production red `#c0392b`, test orange
  `#d35400`, development green `#1e8449`, none grey `#57606a`; *Same as connection colour*
  falls back to the environment's when the connection has no colour. The bar is solid and
  looks the same in both themes; its text is black or white, whichever contrasts more
  (>= 4.5:1 for every colour offered, covered by tests).
- **Native-app selection**: the chrome (tree, top bar, tabs, status bar, toolbars, buttons,
  labels, menus, titles) is not selectable; a double-click in the tree never selects text.
  Fields, result values (tree and table), query code, the explain summary, connection
  details, error messages and the About values stay selectable for copying.
- **Errors in the interface**: a failing component no longer blanks the window. The
  explorer tree, the tab content, the connection manager pane and the Settings content
  show "Something went wrong in this panel" with Retry and the error in a details box;
  anything else shows a full-window message with *Reload window*.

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
- `appearance.workspaceColor: { style: 'none' | 'line' | 'border' | 'tint'; strength: 0–40 }`
  replaces the `tintWorkspace` boolean: on load `true` becomes `{ style: 'tint', strength:
  12 }`, `false` or missing `{ style: 'none', strength: 12 }`.
  `appearance.warningBarColor: 'environment' | 'connection' | <palette colour>`, missing
  read as `'environment'`. Main validates both (invalid values reject the entry); the
  renderer also normalises what it receives (`shared/connections/appearance.ts`), so data
  from an older main process never breaks a component.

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
timeout and cancel, parser safety, shell formatting round trips. Appearance: `workspaceColor` validation and the
`tintWorkspace` migration, renderer normalisation, warning bar colours and their text
contrast, tint cap per palette colour and theme, gradient stops never above the cap, the
Safety and appearance draft (dirty, save, discard, failed save), error boundary. The end-to-end flow
(connect, tree, query, table, Explain, language and theme switch) was checked by driving the
packaged renderer with Playwright.

## Open questions

- **SSH host keys are not verified yet**: every server key is accepted. A known-hosts store
  with a fingerprint confirmation on first connection is needed before 1.0.
- Should Settings get a default query timeout now, or with the Settings page (Phase 6)?

## Changelog

- 2026-12-14 — first version (@mongrove-maintainers)
- 2026-12-15 — tabs of a disconnected connection are remembered and offered again on reconnect (@mongrove-maintainers)
- 2026-12-15 — workspace colour style per connection (none, line, border, tint as soft gradients, with strength and a whole-window preview) replacing the "tint workspace" switch; warning bar colour per connection; explicit Save / Discard in the Safety and appearance pane; non-selectable chrome; the window no longer goes blank on errors (error boundaries) (@mongrove-maintainers)
- 2026-12-15 — opening a collection runs the query sorted by `_id` descending; collection document count in the status bar (`explorer:estimatedCount`, read access in server mode) (@mongrove-maintainers)
- 2026-12-15 — warning bar moved under the tab strip; line and border workspace styles are not drawn while it is shown (@mongrove-maintainers)
- 2026-12-16 — *Server status* node under each connection and *Profiler and slow queries* on databases in the tree menu (features/server-status.md, features/profiler.md) (@manuxio)
- 2026-12-16 — connection lost: amber dot in the tree and a line in its tabs while no server answers (`lostSince` on the status), *Reconnect now* (`connections:reconnect`); authorization and network errors get their own codes (`errors:query.notAuthorized`, `errors:query.connectionLost`) and states (features/error-states.md) (@mongrove-maintainers)
- 2026-12-16 — the warning bar wraps the message under the title in narrow windows instead of breaking it letter by letter; server mode says secrets are stored encrypted on the server instead of in the system keychain (@manuxio)
- 2026-12-16 — tint: one continuous gradient across the window instead of a separate gradient per part (@manuxio)
- 2026-12-17 — tint: the gradient continues over the tab content as a see-through veil (@manuxio)
- 2026-12-17 — tint: a single see-through layer over the whole window replaces the chrome
  gradient and the content veil, so the gradient no longer restarts at the tab content;
  the strength cap now accounts for text tinted by the layer (@manuxio)
- 2026-12-17 — document totals are counted only on request: no background count after a
  find, and the status bar shows *Count documents* (features/manual-count.md) (@manuxio)
- 2026-12-17 — authentication methods X.509, LDAP (PLAIN), Kerberos (GSSAPI), AWS IAM and OIDC in the Authentication tab, connection strings and details (features/auth-mechanisms.md) (@manuxio)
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
  in place, and the actions New connection, Paste URI, Edit, Duplicate, Delete… and
  Connect. Double-click or Enter on a connection connects.
- **Safety and appearance** (detail pane) works on a draft: changes show at once in the
  pane's previews but are saved, and reach the workspace, only with **Save** (Ctrl/Cmd+S
  while the manager has focus). **Discard changes** goes back to the saved values; both are
  disabled while nothing changed, and an "Unsaved changes" mark shows when something did.
  Selecting another connection, closing the manager (Esc, ×, click outside), Connect,
  Edit…, Duplicate, New connection or Paste URI with unsaved changes first asks
  **Save** / **Discard** / **Cancel** (Connect after Save uses the saved values). A failed
  save shows its error in the pane and keeps the draft. Fields, in order:
  - *Environment* and *Connection colour*.
  - *In the workspace*: None / Line / Border / Tint (needs a colour; default None), how the
    colour shows while a tab of this connection is active. With Tint, a *Tint strength*
    slider (0–40 %, step 2, default 12 %).
  - *Show a warning bar above the workspace*, with title, message and *Bar colour*:
    *Same as environment* (default), *Same as connection colour* or a palette colour, each
    option showing the colour it resolves to, and a live preview of the bar.
  - *Preview*: a small mock window (top bar, warning bar, sidebar, tab strip with an active
    tab, content, status bar) in the current theme, drawn with the same tokens, markers and
    CSS as the real workspace, showing the whole result. When the tint is capped for
    readability, "Limited to N% to keep text readable" appears under it.
  - *Read-only by default*, *Typed confirmation*.
- **Connection dialog** (mockup 04): tabs General, Authentication, TLS, SSH tunnel, Advanced;
  *Test connection* shows the topology, replica set name and time, or a translated error.
- **Tree**: shows open connections only. The environment badge comes before the connection
  name so it stays visible in a narrow sidebar. *Collection history* is shown disabled until
  the history feature exists.
- **Tabs**: a new tab every time a collection is opened (several per collection allowed),
  reorderable by drag, closed with ×, middle-click or Ctrl+W; Ctrl+Tab / Ctrl+Shift+Tab
  cycle through them. A tab opened from the tree runs its query at once, with Sort
  `{ _id: -1 }` (newest documents first); restored or dragged tabs do not run by themselves.
- **Status bar**: on the right, a *Count documents* button for the active tab's collection;
  clicking it shows the number of documents (`estimatedDocumentCount`, from the collection's
  metadata). Never counted on its own (features/manual-count.md).
- **Warning bar**: under the tab strip, across the main area (it belongs to the active tab), in the colour chosen for it,
  with *Unlock editing in this tab* / *Lock editing*. Unlocking a tab of a production
  connection asks for confirmation. While the bar is shown, the *line* and *border*
  workspace colour styles are not drawn (the bar already marks the workspace); *tint* is.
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
- **URI options**: a saved *URI* connection keeps in its string only options that read no
  file, carry no secret, choose no identity and weaken no check (`STORED_URI_OPTIONS` in
  `src/shared/connections/uri.ts`: pool sizes, timeouts, compressors, `replicaSet`,
  `directConnection`, `loadBalanced`, retryable reads and writes, write and read concern,
  `readPreferenceTags`, `maxStalenessSeconds`, `srvMaxHosts`, `srvServiceName`, `appName`).
  TLS options (`tls`, `tlsCAFile`, `tlsCertificateKeyFile`, `tlsInsecure`,
  `tlsAllowInvalid*`), authentication options (`authMechanism`, `authMechanismProperties`,
  `authSource`) and `readPreference` move to the TLS, Authentication and Advanced settings,
  so the dialog shows what is used and the server-mode file rule applies; the key file
  password and the AWS session token move to the encrypted secrets. Any other option
  (`proxyHost`, `tlsCRLFile`…) is refused with `errors:uri.unsupportedOption` (dialog:
  `validation.uriUnsupportedOption`). Main refuses a save whose string still carries an option
  outside the list, and refuses to connect with one (`errors:connection.uriOptionNotAllowed`).
  Strings saved by older versions are converted when `connections.json` is loaded (secrets
  found in them are discarded: enter them again).
  Options other MongoDB clients add for themselves (prefix `3t.`, such as `3t.uriVersion`) are
  ignored and never stored; `3t.connection.name` becomes the connection's name. When a pasted
  string is refused, the dialog names the unsupported options (`pasteUri.unsupportedOptions`).
- **Secrets** are stored only when `safeStorage` encryption is available. On Linux the
  `basic_text` backend counts as unavailable. Otherwise saving fails with a clear error;
  nothing is ever written in plain text.
- **SSH**: a local port on 127.0.0.1 is chosen automatically. Replica sets over SSH connect
  directly to the first seed host (`directConnection`). SRV URIs over SSH are refused. With
  TLS through a tunnel the certificate is still checked against the real host name. The SSH
  server's host key is checked against the trusted keys, with trust on first use
  (features/ssh-host-keys.md). The local port accepts loopback peers only, at most 512
  sockets at a time, and is closed with its connection (disconnect, failed connect, end of a
  test, lost SSH session). **Residual risk:** while the connection is open, any process of the
  same computer (in server mode, of the server's host or pod) can connect to that port and
  reach the MongoDB server through the tunnel. It still has to authenticate to MongoDB; the
  peer cannot be pinned to Mongrove because the SmartShell worker, a separate process, uses
  the same port.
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
  document is read to know whether a next page exists. The total is counted only
  when the user asks (*Count*, *Run count*) and can be cancelled (features/manual-count.md).
- **Stop** aborts the request in Mongrove and kills the server operation (found by its
  `comment`) when the user has the privilege.
- **Workspace colour** follows the active tab's connection (switching to a tab of another
  connection switches style); nothing shows when that connection has no colour or None:
  - *Line*: a 3 px line in the colour along the full width of the bottom of the top bar,
    drawn over its border (no layout change, no background change).
  - *Border*: a 2 px frame in the colour around the main area (tab strip and tab content),
    inside the window; a real border, so it never covers scrollbars.
  - *Tint*: one soft radial gradient from the window's top-left corner with ease-out stops
    (no hard edges), drawn as a single see-through layer over the whole window, chrome and
    tab content alike, so it is one gradient without seams; clicks go through it, and
    menus, dialogs and tooltips (outside the window's layout) stay neutral. The strength is
    the layer's opacity at its strongest point (the top-left corner), lowered per colour
    and theme so that every text, which the layer tints too, keeps at least 4.5:1 on the
    chrome and on the tab content.
    - **Layer colour**: the connection colour made vivid, with the same hue and lightness
      at the highest chroma sRGB allows (orange `#d35400` is already there; red
      `#c0392b` becomes `#d10a00`), so close hues stay apart even when faint.
    - **Light theme**: the layer is multiplied over the window (`mix-blend-mode:
      multiply`). What shows is a stronger but lighter tint, the colour's hue close to the
      chrome's lightness, and dark text stays dark instead of being washed out. Palette
      colours cap at 23 % (red: the danger text is red too) to 37 %, yellow reaches the
      40 % maximum. Red and orange are about 1.8× further apart than with the plain
      overlay at the default strength.
    - **Dark theme**: the layer blends normally (multiplying a dark surface would hide it);
      palette colours cap at 18–25 %.
    - A plain overlay of the hue at the chrome's lightness was measured and rejected: the
      see-through layer lightens the text as well, so the cap fell to about 11 % and the
      tint became almost invisible.
  - Tabs keep their top border in their connection colour in every style.
  - Implementation: `data-workspace-color` and `--tint`, `--tint-layer` (the vivid
    colour), `--tint-strength-light`, `--tint-strength-dark` on `<html>`; `app/styles.css` turns them into inherited
    variables read by the parts marked `data-workspace-part` (shell, top-bar, sidebar, main,
    tab-strip, status-bar); the tint layer is the shell's `::after`. The preview sets the
    same on its mock window.
- **Warning bar colour**: *Same as environment* uses production red `#c0392b`, test orange
  `#d35400`, development green `#1e8449`, none grey `#57606a`; *Same as connection colour*
  falls back to the environment's when the connection has no colour. The bar is solid and
  looks the same in both themes; its text is black or white, whichever contrasts more
  (>= 4.5:1 for every colour offered, covered by tests).
- **Native-app selection**: the chrome (tree, top bar, tabs, status bar, toolbars, buttons,
  labels, menus, titles) is not selectable; a double-click in the tree never selects text.
  Fields, result values (tree and table), query code, the explain summary, connection
  details, error messages and the About values stay selectable for copying.
- **Errors in the interface**: a failing component no longer blanks the window. The
  explorer tree, the tab content, the connection manager pane and the Settings content
  show "Something went wrong in this panel" with Retry and the error in a details box;
  anything else shows a full-window message with *Reload window*.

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

- New files in the app data folder: `connections.json`, `secrets.json` (encrypted values),
  `known-hosts.json` (trusted SSH host keys, features/ssh-host-keys.md).
- BSON values cross IPC as canonical EJSON; results are read with `promoteValues: false`, so
  Int32, Int64, Double and Decimal128 stay distinct.
- `appearance.workspaceColor: { style: 'none' | 'line' | 'border' | 'tint'; strength: 0–40 }`
  replaces the `tintWorkspace` boolean: on load `true` becomes `{ style: 'tint', strength:
  12 }`, `false` or missing `{ style: 'none', strength: 12 }`.
  `appearance.warningBarColor: 'environment' | 'connection' | <palette colour>`, missing
  read as `'environment'`. Main validates both (invalid values reject the entry); the
  renderer also normalises what it receives (`shared/connections/appearance.ts`), so data
  from an older main process never breaks a component.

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
timeout and cancel, parser safety, shell formatting round trips. Appearance: `workspaceColor` validation and the
`tintWorkspace` migration, renderer normalisation, warning bar colours and their text
contrast, tint cap per palette colour and theme, gradient stops never above the cap, the
Safety and appearance draft (dirty, save, discard, failed save), error boundary. The end-to-end flow
(connect, tree, query, table, Explain, language and theme switch) was checked by driving the
packaged renderer with Playwright.

## Open questions

- Should Settings get a default query timeout now, or with the Settings page (Phase 6)?

## Changelog

- 2026-12-14 — first version (@mongrove-maintainers)
- 2026-12-15 — tabs of a disconnected connection are remembered and offered again on reconnect (@mongrove-maintainers)
- 2026-12-15 — workspace colour style per connection (none, line, border, tint as soft gradients, with strength and a whole-window preview) replacing the "tint workspace" switch; warning bar colour per connection; explicit Save / Discard in the Safety and appearance pane; non-selectable chrome; the window no longer goes blank on errors (error boundaries) (@mongrove-maintainers)
- 2026-12-15 — opening a collection runs the query sorted by `_id` descending; collection document count in the status bar (`explorer:estimatedCount`, read access in server mode) (@mongrove-maintainers)
- 2026-12-15 — warning bar moved under the tab strip; line and border workspace styles are not drawn while it is shown (@mongrove-maintainers)
- 2026-12-16 — *Server status* node under each connection and *Profiler and slow queries* on databases in the tree menu (features/server-status.md, features/profiler.md) (@manuxio)
- 2026-12-16 — connection lost: amber dot in the tree and a line in its tabs while no server answers (`lostSince` on the status), *Reconnect now* (`connections:reconnect`); authorization and network errors get their own codes (`errors:query.notAuthorized`, `errors:query.connectionLost`) and states (features/error-states.md) (@mongrove-maintainers)
- 2026-12-16 — the warning bar wraps the message under the title in narrow windows instead of breaking it letter by letter; server mode says secrets are stored encrypted on the server instead of in the system keychain (@manuxio)
- 2026-12-16 — tint: one continuous gradient across the window instead of a separate gradient per part (@manuxio)
- 2026-12-17 — tint: the gradient continues over the tab content as a see-through veil (@manuxio)
- 2026-12-17 — tint: a single see-through layer over the whole window replaces the chrome
  gradient and the content veil, so the gradient no longer restarts at the tab content;
  the strength cap now accounts for text tinted by the layer (@manuxio)
- 2026-12-17 — document totals are counted only on request: no background count after a
  find, and the status bar shows *Count documents* (features/manual-count.md) (@manuxio)
- 2026-12-17 — tint: the layer colour is the connection colour at its highest chroma, and the
  light theme multiplies it over the window, so red and orange tints are told apart; caps
  23–40 % (light) and 18–25 % (dark) (@manuxio)
- 2026-12-17 — Explain shows the visual plan (stage cards, problems, rejected plans) with the raw output as a toggle, and can ask for `allPlansExecution` (features/visual-explain.md) (@manuxio)
- 2026-12-17 — SSH host keys are verified (known hosts with trust on first use; errors
  `errors:ssh.hostKeyUnknown` / `hostKeyMismatch` carry the key in `error.hostKey`); the open
  question is resolved (features/ssh-host-keys.md) (@manuxio)
- 2026-12-17 — security: saved *URI* connection strings keep only an allow list of options;
  TLS, authentication and read preference options move to the settings and secrets (key file
  password, AWS session token) to the secret store, other options are refused; checked on
  save and again on connect; older strings are converted on load. The SSH tunnel port accepts
  loopback peers only and a bounded number of sockets; residual risk documented (@manuxio)
- 2026-12-18 — pasted connection strings: options other clients add (`3t.*`) are ignored, the
  client's connection name is used, and a refusal names the unsupported options (@manuxio)
