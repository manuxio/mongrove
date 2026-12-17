---
title: Databases and collections
slug: database-management
status: implemented
area: explorer
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Databases and collections

## Summary

Create, rename and drop databases and collections from the side tree, create capped
collections and views, and edit the validation rules of a collection (PROJECT.md §15), with
the protections of §13 (confirmation, typed name, read-only connections).

## Problem

Today the tree only browses: creating a collection, adding a view or changing a validator
means opening another tool or typing commands in a shell, with no confirmation and no
check against the connection's protections.

## User experience

### Where
Context menu of the side tree, after *Refresh* / *Copy name*, in its own group:

| Node | Items |
|---|---|
| Connection (connected) | *Create database…* |
| Database | *Create collection…*, *Drop database…* |
| *Collections* group | *Create collection…* |
| Collection | *Rename collection…*, *Validation rules…*, *Drop collection…* |
| Time series collection | *Drop collection…* |
| View | *Drop view…* |

`system.*` collections, GridFS buckets, indexes and the other groups get no items.

### Read-only connections and access
- **Read-only access** (server mode): the items are shown disabled under the label
  *Read-only access: no database changes*. *Validation rules…* still opens, read-only.
- **Connections that open read-only** (`appearance.readOnlyByDefault`): the items are
  disabled and the group starts with **Unlock database changes**. On a production
  connection it asks first (*Unlock database changes?*); otherwise it unlocks at once. The
  unlock is per connection, in memory, and lasts until the connection is disconnected (or
  *Lock database changes* on the connection node). It is separate from the lock of query
  tabs: unlocking a tab does not unlock database changes, and vice versa.
  *Validation rules…* opens read-only while locked, with a hint saying how to unlock.
- Every drop still asks for confirmation, unlocked or not.

### Create database
Dialog *Create database*: **Database name**, **First collection name** (MongoDB creates a
database with its first collection: a hint says so), **Type** (*Collection* or *Capped
collection*) and optional **Validation rules** as below. *Create* creates the collection;
the tree reloads the connection's databases.

### Create collection
Dialog *Create collection* (the database in the header): **Name**, **Type**:
- *Collection*;
- *Capped collection*: **Maximum size (bytes)** (required, whole number > 0) and **Maximum
  documents** (optional);
- *View*: **Source collection or view** (suggestions from the loaded collections of the
  database) and **Pipeline**, an array of stages in shell syntax (`[{ $match: { … } }]`,
  `ISODate(…)`, `ObjectId(…)`…), empty means `[]`.

For collections and capped collections, the switch **Validation rules** shows the
validator editor (see below). Errors are shown under the field (names, numbers, pipeline
and validator with line and column); a server error is shown at the bottom of the dialog
with the server's own message. After *Create*, the tree reloads the database.

### Rename collection
Dialog *Rename collection* (`database.collection` in the header): **New name** and the
switch **Replace an existing collection with this name** (`dropTarget`). With the switch
on, the *Rename* button is red and, on connections with typed confirmation, the target
name must be typed. MongoDB cannot rename views or time series collections, so they have
no *Rename* item.

### Drop database / collection / view
Dialog *Drop database?* / *Drop collection?* / *Drop view?* with what will be lost, a note
that open query tabs on it close, and a red **Drop** button. On connections with typed
confirmation (`appearance.typedConfirmation`) the database or collection name must be typed
exactly; main checks it again and refuses the request without it.

### Validation rules
Dialog *Validation rules* (`database.collection` in the header) loads the current rules
(`listCollections` options) and shows:
- **Validator**: the validator document in shell syntax (`{}` when there is none);
- **Validation level**: *Off*, *Strict*, *Moderate*;
- **Validation action**: *Error*, *Warn*.

*Save* sends `collMod`; an empty document removes the rules. A hint says that the rules
apply to inserts and updates from now on and that existing documents are not checked.
Closing the dialog (Escape, close button, click outside, *Cancel*) with rules other than
the loaded ones asks *Discard changes?*; unchanged or read-only rules close at once.

## Behaviour details

- **Names** (checked live in the dialogs and again in main, same rules):
  - database: not empty, none of `/ \ . " $ * < > : | ?` or the null character, at most
    63 bytes (UTF-8);
  - collection / view / view source: not empty, no `$`, no null character, must not start
    with `system.`, and `database.collection` at most 255 bytes.
- `admin`, `config` and `local` cannot be dropped; `system.*` collections cannot be dropped
  or renamed (main refuses them too).
- *Create* on an existing name fails with *A collection or view with this name already
  exists* (Mongrove checks first: MongoDB 7+ accepts a `create` that changes nothing).
- Rename to the same name is refused; rename to an existing name without *Replace* fails
  with the same *already exists* message.
- Capped size and max: whole numbers from 1 to 2^53 − 1; MongoDB rounds the size up to a
  multiple of 256.
- **Open tabs**:
  - drop collection / view: query and index tabs on it close; their pending document
    changes are discarded (the collection no longer exists);
  - drop database: every tab on a collection of that database closes;
  - rename: tabs on the collection follow it to its new name (title, breadcrumb, next run);
    with *Replace*, tabs on the replaced collection close. Results already shown stay
    until the next run.
- **Tree refresh**: after *Create database* and *Drop database* the connection's database
  list reloads; after a collection change the database reloads. Dropping the last loaded
  collection of a database reloads the connection too, since MongoDB removes the empty
  database.
- *Validation rules* is offered for regular collections only; views have no validator and
  time series collections do not support one.

## Translations

New namespace `databaseAdmin` (menu items, dialogs, hints, error codes
`databaseAdmin:errors.*`). Shell syntax examples are quoted ICU literals. MongoDB terms kept
as they are in both languages: *collection*, *capped*, *pipeline*, `$jsonSchema`,
`system.`, `admin` / `config` / `local`. Server errors keep the server's message.

## Safety

- **Destructive operations** (drop database, drop collection / view, rename with
  *Replace*) always ask for confirmation; on connections with typed confirmation the name
  must be typed, and main refuses the request when `confirmName` is missing or different.
- Connections that open read-only need *Unlock database changes* (confirmed on production);
  read-only access never allows them.
- Server mode: every `databaseAdmin:*` channel needs read & write access to the connection,
  except `databaseAdmin:collectionOptions` (reading the rules), which needs read access.
  The tree's unlock is an interface safeguard only; the server enforces access.
- No load beyond the command itself: nothing scans collections.

## Data and compatibility

- Validators and pipelines are parsed with the safe shell parser (never evaluated) and
  sent as canonical EJSON; validators are read back with every BSON type
  (`promoteValues: false`), and plain numbers typed in the validator keep the type they
  had (as in the document editor).
- No new settings or files.
- Views need MongoDB 3.4+, `validationAction: 'warn'` and `collMod` validators 3.2+.

## Implementation notes

- Shared: `src/shared/types/database-admin.ts` (requests, error codes),
  `src/shared/database-admin/names.ts` (name rules), `parse-pipeline.ts` (pipeline in
  shell syntax, positions mapped to the typed text).
- Main: `src/main/services/database-admin/database-admin-service.ts`
  (`createCollection`, `dropDatabase`, `dropCollection`, `renameCollection`,
  `collectionOptions`, `setValidation`), IPC in `src/main/ipc/database-admin.ts` (shape
  validation; one service in the desktop app, one per user in server mode).
- Channels `databaseAdmin:createCollection`, `:dropDatabase`, `:dropCollection`,
  `:renameCollection`, `:collectionOptions`, `:setValidation`. *Create database* uses
  `createCollection` on the new database.
- Renderer: `src/renderer/src/features/database-admin/` (menu items, dialog host and
  dialogs, unlock store, tab and tree updates); the explorer tree mounts
  `DatabaseAdminMenuItems` and `DatabaseAdminDialogs`.

## Tests

- Service, against `mongodb-memory-server`: create database with its first collection,
  capped (size, max), validator with BSON types kept, view with pipeline; invalid names and
  options refused; existing name; drop collection and database; typed confirmation
  refused / accepted; protected databases and `system.*`; rename, rename onto an existing
  collection with and without `dropTarget` + typed confirmation; validation defaults,
  `collMod` set and remove; missing collection.
- IPC: request validation and registration (service and per-user factory).
- Shared: name rules, pipeline parsing (positions, no code execution).
- Server policy: write access for every change, read access for the options.
- Renderer: access states (read-only access, locked, unlocked), tabs after rename / drop,
  unlock forgotten on disconnect.

## Alternatives considered

- Locking database changes with the tab lock: there is no tab in the tree, and the
  operations are per connection, so the unlock is per connection.
- Closing the tabs of a renamed collection: following the rename keeps the user's query and
  pending edits, which stay valid for the same documents.
- A separate `createDatabase` channel: MongoDB has no such command; it would only call
  `create` on the new database.

## Changelog

- 2026-12-16 — first version, implemented (@manuxio)
- 2026-12-17 — closing *Validation rules* with edited rules asks *Discard changes?* (@manuxio)
