---
title: Users and roles
slug: users-and-roles
status: implemented
area: users
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Users and roles

## Summary

A *Users and roles* tab per connection lists the MongoDB users and custom roles of one
database or of all databases, shows a user's roles, inherited privileges, mechanisms,
restrictions and custom data, and lets the user create, change and drop users and custom
roles (PROJECT.md §11, mockup `05-users-roles.png`).

## Problem

Managing database users means typing `createUser`, `grantRolesToUser` or `createRole`
commands with nested documents in a shell, and reading `usersInfo` output to find out what a
user may actually do. Mistakes are easy and silent (a role granted on the wrong database, a
password typed in clear in the shell history).

## User experience

### Opening
- Tree: a **Users and roles** node is the first entry under every connected connection
  (before the databases). Double-click or Enter opens the tab on **all databases**.
- Tree context menu: *Users and roles* on a connection (all databases) and on a database
  (that database only); *Open* on the node itself.
- Command palette: one *Users and roles: ‹connection›* command per connected connection.
- One tab per connection: opening it again activates the open tab and switches it to the
  requested scope. Title `Users: ‹connection›`; breadcrumb `‹connection› (host) › Users and
  roles`. The tab is restored with the session, can be dragged to another window, and takes
  part in the close actions (it has no collection; its database is its scope, '' for all).

### Header
`Users and roles` with `‹connection› · ‹scope›`, a segmented control **Users · N** /
**Custom roles · N** (custom roles only; the count appears once the list was loaded), and
the lock toggle (*Read-only* / *Editing*) of the other tabs.

### Users
- Toolbar: filter field (*Filter users or roles*: matches the user name or any `role @ db`),
  database scope (*All databases* or one database; the same scope as the roles list),
  *Refresh* (also F5 with the focus in the tab), **Add user** (primary).
- Table: user (monospaced), authentication database, roles as `role @ db` chips (custom
  roles in the accent colour), mechanism (`SHA-256`, `SHA-1, SHA-256`; *SHA-1 only* in the
  warning colour; *external* for users without SCRAM credentials).
- Click / Enter / Space on a row opens the **user detail** on the right:
  - **Password** (masked placeholder) and **Change…**: a dialog with the new password
    (generator, strength hint), sent with `updateUser`.
  - **Mechanisms**: SCRAM-SHA-256 / SCRAM-SHA-1 checkboxes (one must stay). Removing one is
    saved with the other changes; adding one needs a new password (hint, *Save* disabled:
    use *Change…*, which sends the chosen mechanisms with the password).
  - **Granted roles**: one row per role (`readWrite on shop` ×), plus a role + database
    picker and **Grant**. New rows are marked *new*; removed rows disappear.
  - **Custom data** in shell syntax.
  - **All roles (direct and inherited)**, **N privileges in total** (expandable: resource,
    then actions), **Authentication restrictions**.
  - Footer: **Drop user…** (red ghost), **Discard**, **Save changes**.
- **Add user** dialog: user name, authentication database (default: the scope, or `admin`
  for all databases), password with **Generate** (24 random characters), **Show**/**Hide**,
  **Copy** and a strength hint (weak / fair / strong), roles (list + picker), mechanisms
  (both checked by default), custom data.

### Custom roles
- Toolbar: filter (role name, database or inherited role), scope, **Built-in roles**
  switch (off by default), *Refresh*, **Add role**.
- Table: role (with a *built-in* badge), database, inherited roles.
- Role detail: privileges, *Inherits from*, all inherited roles, all inherited privileges;
  for custom roles **Edit…** and **Drop role…**.
- Role editor (create / edit): name and database (fixed when editing), **privileges** (one
  row per resource: *Database or collection* with database and collection fields, empty
  meaning *any*; *Cluster*; *Any resource*; actions picked from the MongoDB action list or
  typed), **inherited roles** (list + picker).
- Closing the *Add user* dialog or the role editor (Escape, close button, click outside,
  *Cancel*) after typing or changing something asks *Discard changes?*; an untouched form
  closes at once.

### Role picker
A role field with suggestions (the built-in roles of the chosen database: `read`,
`readWrite`, `dbAdmin`, `dbOwner`, `userAdmin`, plus the admin-only ones such as `root`,
`clusterMonitor`, `readAnyDatabase` on admin; and the custom roles known in that database),
a database select (databases of the connection and `admin`) and the action button. Any
name can be typed; the server checks it.

### States
- Loading: *Loading users…* / *Loading roles…*; the previous list stays while refreshing.
- Empty: *No users* / *No custom roles*; filter without matches: *No users match*.
- **Insufficient privileges** (the connected MongoDB user lacks `viewUser` / `viewRole`):
  the list area shows the *Not allowed with this user* state of mockup 14 — lock icon,
  *You are signed in as ‹user›, which has no viewUser privilege on ‹database›. Ask an
  administrator, or connect with another user.* — with **Edit connection** (when the user
  may manage connections), **Copy error** (the server message) and **Retry**.
- Errors of an action are shown in the dialog or the detail panel: translated text (e.g.
  *The connected user is not allowed to do this: it needs a role such as userAdmin…*, *A
  user with this name already exists*) plus the server message.
- All databases, roles: databases whose roles cannot be read are skipped with a warning
  line naming them.

## Behaviour details

- Users of all databases: `usersInfo: { forAllDBs: true }` on admin; of one database:
  `usersInfo: 1` on it. Sorted by name, then database.
- User detail: `usersInfo: { user, db }` with `showPrivileges` and
  `showAuthenticationRestrictions`, read with BSON types preserved (custom data keeps
  Int32, Long, dates…).
- Roles of one database: `rolesInfo: 1` with `showBuiltinRoles` as the switch says. Of all
  databases: `listDatabases` (`nameOnly`, `authorizedDatabases`) plus `admin`, without
  `local` and `config`, then `rolesInfo: 1` per database; built-in roles only from `admin`
  (they are the same in every database). Custom roles first, then by database and name.
  A database that holds roles but no data is not listed by `listDatabases`: choose it as
  scope to see its roles.
- Save of a user: `updateUser` (mechanisms and / or custom data, only what changed), then
  `grantRolesToUser`, then `revokeRolesFromUser`. If a step fails the error is shown and
  the following steps are not run; *Refresh* shows the user as it is.
- Clearing custom data sends an empty document.
- Built-in roles cannot be edited or dropped (refused in main too).
- `createRole` / `updateRole` replace the privileges and inherited roles as a whole.
- The password field is never filled with the current password (MongoDB cannot return it).

## Translations

Namespace `users` (`src/shared/locales/{en,it}/users.json`): tab title and tooltip, tree
node, menus, sections, toolbars, tables, detail panel, dialogs, picker, privilege editor,
states and the error codes `users:errors.*`. Also `tabs:breadcrumb.users` and
`palette:command.openUsers`. Not translated: MongoDB names — role names (`readWrite`),
privilege actions (`find`, `serverStatus`), mechanisms (`SCRAM-SHA-256`), privileges named
in the insufficient-privileges message (`viewUser`, `viewRole`) and server messages.

## Safety

- Every change (create, change password, mechanisms, custom data, grant, revoke, drop, role
  create / edit / drop) is a write: hidden or disabled while the tab is locked. A new tab
  starts locked on connections with *Open read-only*; unlocking a production connection
  asks for confirmation, as in the other tabs.
- **Revoke** (on *Save changes* with removed roles), **Drop user** and **Drop role** always
  ask for confirmation; on connections with *Typed confirmation* the user or role name must
  be typed, and main checks it again (`confirmName`).
- **Passwords** cross IPC only in `users:create` and `users:update`; they are passed to the
  server and forgotten: never stored, logged, returned in a response or put in an error
  message. In the renderer the password lives only in the state of the open dialog, which is
  unmounted when the dialog closes. Generated passwords use `crypto.getRandomValues` with
  rejection sampling (no modulo bias).
- **Server mode**: listing and details (`users:list`, `users:get`, `users:listRoles`,
  `users:getRole`) need read access to the connection (MongoDB still checks `viewUser` /
  `viewRole`). Every change needs write access **and global admin**: user management can
  grant anyone any privilege on the database, so it is kept to the people who already
  administer Mongrove. Non-admins see the tab read-only with an explanation.
- Load: metadata commands only; the all-databases roles list runs one `rolesInfo` per
  database.

## Data and compatibility

- Custom data travels as canonical EJSON both ways and is typed in shell syntax (parsed with
  the shell parser, never evaluated).
- No new settings or files.
- Works with MongoDB 4.0+ (SCRAM-SHA-256 needs 4.0; `authorizedDatabases` is ignored by
  older servers).

## Implementation notes

- `src/shared/types/users.ts`: requests, responses, `USERS_ERROR_CODES`, limits.
- `src/shared/users/catalog.ts`: built-in roles and privilege actions (MongoDB names).
- `src/main/services/users/users-service.ts`: `UsersService`, Electron-free, used by the
  desktop app and server mode; error mapping (Unauthorized, UserNotFound, RoleNotFound,
  duplicates) and typed confirmation.
- `src/main/ipc/users.ts`: validation and registration of the `users:*` channels; policies
  in `src/server/policy/channel-policy.ts` (`adminWrite` for changes).
- Renderer `features/users/`: tab view, sections, tables, detail panels, dialogs, picker,
  privilege editor, pure model (`users-model.ts`); tab kind `users` (types, snapshot,
  store `openUsersTab` / `setUsersScope`, title, breadcrumb, palette); tree node `users` and
  context menu items; `canManageMongoUsers` in `access/permissions.ts`.
- No new dependency.

## Tests

- `users-service.test.ts` against an auth-enabled `mongodb-memory-server`: create / list /
  detail with inherited privileges and typed custom data, sign in with the new and the
  changed password, mechanisms, grant / revoke, drop with typed confirmation, duplicates and
  missing users, custom roles (create, list one / all databases, built-in switch, detail,
  update, drop), admin roles with cluster privileges, built-in roles refused, and a user
  with only `read` getting `notAuthorized`.
- `users.test.ts` (IPC): validation of every request shape, passwords never in messages,
  registration of every channel.
- `channel-policy.test.ts`: read vs admin-write policies and the full role matrix.
- `users-model.test.ts`: filters, role diffs, mechanisms, password generator and strength,
  custom data parsing / formatting, privilege rows.
- `tree-model.test.ts`: the *Users and roles* node.
- Manual end-to-end with the built app (Playwright): list, create, edit, revoke, drop.

## Alternatives considered

- Applying role grants and revokes immediately on click (as some tools do): rejected in
  favour of the mockup's *Save changes* / *Discard*, so a revoke is confirmed together with
  the other changes.
- A separate *Custom roles* tab: the mockup puts users and roles in one tab with a switch.
- Allowing changes to any user with write access in server mode: rejected (see Safety).

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-17 — closing *Add user* or the role editor with changes asks *Discard changes?* (@manuxio)
