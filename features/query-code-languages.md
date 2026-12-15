---
title: Query code in Node.js, Python and PHP
slug: query-code-languages
status: implemented
area: query
authors: ["@mongrove-maintainers"]
created: 2026-12-15
since:
issue:
pr:
superseded_by:
---

# Query code in Node.js, Python and PHP

## Summary

The **Query code** tab of a collection query shows the typed query not only in MongoDB Shell
syntax but also as a ready-to-run program for **Node.js** (official `mongodb` driver),
**Python** (PyMongo) and **PHP** (`mongodb/mongodb` library), so developers can paste the
query straight into their application.

## Problem

Translating a query from the shell into driver code by hand is slow and error prone: BSON
types (ObjectId, dates, 64-bit integers, decimals, UUIDs, regular expressions) are written
differently in every language, and a small mistake silently changes the query (an `Int64`
becoming a `Double`, a date in the local time zone, a lost regex option).

## User experience

- In the **Query code** tab, a segmented control labelled *Language* offers
  **MongoDB Shell**, **Node.js**, **Python** and **PHP**. MongoDB Shell is the default.
- The chosen language is remembered for the session and shared by every Query code tab.
- The code updates as the user types in Query, Projection, Sort, Skip and Limit.
- **Copy code** copies the code of the language on screen.
- The code is syntax-highlighted in the chosen language.

## Behaviour details

- **Shell**: unchanged (`db.getSiblingDB(…).getCollection(…).find(…)`, see PROJECT.md §4).
- **Node.js**: an ES module with `import { MongoClient, … } from 'mongodb'`, top-level
  `await`, `client.db(…).collection(…)`, `find(filter, { projection, sort, skip, limit })` and
  `.toArray()`, closing the client in `finally`.
- **Python**: `from pymongo import MongoClient`, BSON classes from `bson`, `client[db][coll]`,
  `find(query, projection).sort([(key, direction), …]).skip(n).limit(n)`.
- **PHP**: `require 'vendor/autoload.php'`, `use MongoDB\Client` and `MongoDB\BSON\…` classes,
  `$client->selectCollection(db, coll)`, `find($filter, ['projection' => …, 'sort' => …,
  'skip' => …, 'limit' => …])`.
- Empty projection and sort, and zero skip and limit, are omitted.
- Only the imports actually used are written (Python: standard library first, then `bson`
  and `pymongo`; long import lists are wrapped one name per line).
- Literals are printed on one line when they fit in 80 columns, else one key per line.
- **Connection string**: always the placeholder `mongodb://localhost:27017` with a comment
  asking to replace it. The real connection URI, host, user or password is never written.
- Database and collection names are escaped as string literals of the language.
- **A field with a syntax error** is not translated: the code contains a comment saying that
  the field has a syntax error; the filter becomes `{}`, an invalid projection or sort is
  left out. The shell keeps the field as typed (existing behaviour).

### BSON types

| Value | Node.js | Python | PHP |
|---|---|---|---|
| ObjectId | `new ObjectId('…')` | `ObjectId("…")` | `new ObjectId('…')` |
| Date | `new Date('ISO')` | `datetime(y, m, d, …, tzinfo=timezone.utc)`; `DatetimeMS(ms)` outside years 1–9999 | `new UTCDateTime(ms) /* ISO */` |
| Int32 | `5` | `5` | `5` |
| Double | `1.5`; `new Double(1)` when integral | `1.0`, `3000000000.0`, `float("nan")` | `1.0`, `NAN`, `INF` |
| Int64 | `Long.fromNumber(5)`; `Long.fromString('…')` beyond 2^53 | `Int64(n)` | `new Int64(5)`; `new Int64('…')` beyond 2^53 |
| Decimal128 | `Decimal128.fromString('…')` | `Decimal128("…")` | `new Decimal128('…')` |
| UUID | `new UUID('…')` | `Binary.from_uuid(UUID("…"))` | `new Binary(hex2bin('…'), Binary::TYPE_UUID)` |
| Binary | `Binary.createFromBase64('…', subtype)` | `Binary(bytes.fromhex("…"), subtype)` | `new Binary(hex2bin('…'), subtype)` |
| Timestamp | `new Timestamp({ t, i })` | `Timestamp(t, i)` | `new Timestamp(i, t)` |
| Regex | `/source/flags` or `new BSONRegExp(…)` | `Regex(r"…", "options")` | `new Regex('…', 'options')` |
| MinKey / MaxKey | `new MinKey()` | `MinKey()` | `new MinKey()` |
| Code | `new Code('…', scope)` | `Code("…", scope)` | `new Javascript('…', scope)` |
| Symbol | `new BSONSymbol('…')` | string | string |
| DBRef | `new DBRef(…)` | `DBRef(…)` | `['$ref' => …, '$id' => …, '$db' => …]` |
| null / undefined | `null` / `undefined` | `None` | `null` |

- A plain integer outside the int32 range is a Double for the Node.js driver (which runs the
  query in Mongrove), so Python and PHP write it as a float (`3000000000.0`) to keep the type.
- A JavaScript regular expression is sent by the Node.js driver with the options `i`, `m`
  and `s` (from `g`); Python and PHP write exactly those options, so all languages run the
  same query.
- PHP: an empty or list-like document (`{"0": …, "1": …}`) is written as `(object) [...]`,
  otherwise the PHP driver would store it as a BSON array.

## Translations

- `results:code.language` — label of the language control.
- `results:code.label` — accessible name of the code block, with `{language}`.
- `results:code.comment.connectionString` and `results:code.comment.invalidField` (ICU
  `select` on the field) — comments written into the generated code, in the UI language.
- Language names (MongoDB Shell, Node.js, Python, PHP) are product names and stay
  untranslated.

## Safety

- Read-only: the code is generated locally and never run.
- No secrets: the generated code never contains the connection string, host or credentials.

## Data and compatibility

- BSON types are preserved as described above.
- No new settings or files; the chosen language lives in memory for the session.
- Targets: `mongodb` Node.js driver 6+, PyMongo 4.3+ (`DatetimeMS`), `mongodb/mongodb` 1.x
  with the `mongodb` extension 1.20+ (public `Int64` constructor).

## Implementation notes

- `src/shared/query/code/`: `common.ts` (field parsing, pretty-printer, BSON helpers),
  `node.ts`, `python.ts`, `php.ts`, and `index.ts` with
  `buildFindCode(language, target, query, comments)`. Fields are parsed with
  `parseShellField` (the same parser that runs the query).
- `QueryCodeView.tsx`: language control (in-memory zustand store), Copy code, `CodeBlock`
  with the highlighting language.

## Tests

Unit tests in `src/shared/query/code/*.test.ts` with explicit expected strings: a complete
program per language, options, escaping of names, invalid fields, line wrapping, every BSON
type per language and the translated comments.

## Alternatives considered

- Generating code with a template per language from the shell text: rejected, it cannot keep
  BSON types reliably.
- Saving the language in the settings: not needed for a view preference; a session-wide
  choice keeps the settings file unchanged.

## Changelog

- 2026-12-15 — first version (@mongrove-maintainers)
