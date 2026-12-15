---
title: Query code in driver languages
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

# Query code in driver languages

## Summary

The **Query code** tab of a collection query shows the typed query not only in MongoDB Shell
syntax but also as a ready-to-run program for **Node.js** (official `mongodb` driver),
**Python** (PyMongo), **PHP** (`mongodb/mongodb` library), **C#** (`MongoDB.Driver`),
**Java** (`mongodb-driver-sync`), **Rust** (`mongodb` crate), **Go** (official driver v2),
**C** (libmongoc) and **C++** (mongocxx), so developers can paste the query straight into
their application.

## Problem

Translating a query from the shell into driver code by hand is slow and error prone: BSON
types (ObjectId, dates, 64-bit integers, decimals, UUIDs, regular expressions) are written
differently in every language, and a small mistake silently changes the query (an `Int64`
becoming a `Double`, a date in the local time zone, a lost regex option).

## User experience

- In the **Query code** tab, a select labelled *Language* offers **MongoDB Shell**,
  **Node.js**, **Python**, **PHP**, **C#**, **Java**, **Rust**, **Go**, **C** and **C++**.
  MongoDB Shell is the default. (Ten options do not fit a segmented control.)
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
- **C#**: a program with top-level statements, `using MongoDB.Bson` and `MongoDB.Driver`,
  `BsonDocument` collection initializers with typed `BsonValue`s,
  `collection.Find(filter).Project(…).Sort(…).Skip(n).Limit(n).ToList()` and a `foreach`.
- **Java**: `public class Main` with try-with-resources on `MongoClients.create(…)`,
  `new Document(key, value).append(…)`, `Arrays.asList(…)` for arrays,
  `collection.find(filter).projection(…).sort(…).skip(n).limit(n)` and a for loop printing
  `document.toJson()`.
- **Rust**: `#[tokio::main]` async `main`, `doc! { … }` documents,
  `collection.find(filter).projection(…).sort(…).skip(n).limit(n).await?` (the 3.x action
  API) and a `cursor.advance()` loop.
- **Go**: `bson.D{{Key: …, Value: …}}` documents, `bson.A{…}` arrays,
  `options.Find().SetProjection(…).SetSort(…).SetSkip(n).SetLimit(n)`, cursor iteration
  decoding into `bson.M`; indented with tabs (gofmt). Values that are parsed at run time
  (ObjectId, Decimal128, hex bytes) go through a generic `must` helper.
- **C**: `BCON_NEW(…)` documents (nested `"{" … "}"` and `"[" … "]"`), an `opts` document
  with `projection`, `sort`, `skip` and `limit`, `mongoc_collection_find_with_opts`, a loop
  printing `bson_as_relaxed_extended_json`, and every `*_destroy` / `mongoc_cleanup` call.
  ObjectIds, decimals, binary bytes and code scopes are variables declared before the
  document.
- **C++**: `mongocxx::instance` once, the basic builder (`make_document(kvp(…))`,
  `make_array(…)`), `mongocxx::options::find` with `projection`, `sort`, `skip` and `limit`,
  a range-for printing `bsoncxx::to_json`.
- Empty projection and sort, and zero skip and limit, are omitted.
- Only the imports actually used are written (Python: standard library first, then `bson`
  and `pymongo`; long import lists are wrapped one name per line). The same holds for the
  Java imports, Rust `use` list, Go standard packages and C/C++ includes.
- Literals are printed on one line when they fit in 80 columns (Java: 100), else one key per
  line; long method chains get one call per line.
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

| Value | C# | Java | Rust |
|---|---|---|---|
| ObjectId | `ObjectId.Parse("…")` | `new ObjectId("…")` | `ObjectId::parse_str("…").unwrap()` |
| Date | `new BsonDateTime(new DateTime(…, DateTimeKind.Utc))`; `new BsonDateTime(ms)` outside years 1–9999 | `Date.from(Instant.parse("ISO"))`; `new Date(msL)` outside years 0–9999 | `DateTime::from_millis(ms) /* ISO */` |
| Int32 | `5` | `5` | `5` |
| Double | `1.0`, `double.NaN` | `1.0`, `Double.NaN` | `1.0`, `f64::NAN` |
| Int64 | `new BsonInt64(n)` | `5L` | `5_i64` |
| Decimal128 | `new BsonDecimal128(Decimal128.Parse("…"))` | `Decimal128.parse("…")` | `Decimal128::from_bytes([…]) /* value */` |
| UUID | `new BsonBinaryData(Guid.Parse("…"), GuidRepresentation.Standard)` | `new BsonBinary(UUID.fromString("…"))` | `Uuid::parse_str("…").unwrap()` |
| Binary | `new BsonBinaryData(Convert.FromHexString("…"), BsonBinarySubType.…)` | `new Binary((byte) subtype, Base64.getDecoder().decode("…"))` | `Binary { subtype: BinarySubtype::…, bytes: vec![…] }` |
| Timestamp | `new BsonTimestamp(t, i)` | `new BsonTimestamp(t, i)` | `Timestamp { time, increment }` |
| Regex | `new BsonRegularExpression(@"…", "options")` | `new BsonRegularExpression("…", "options")` | `Regex { pattern: r"…".to_string(), options: … }` |
| MinKey / MaxKey | `BsonMinKey.Value` | `new MinKey()` | `Bson::MinKey` |
| Code | `new BsonJavaScript(…)`, `new BsonJavaScriptWithScope(…)` | `new Code(…)`, `new CodeWithScope(…)` | `Bson::JavaScriptCode(…)`, `Bson::JavaScriptCodeWithScope(…)` |
| Symbol | `BsonSymbolTable.Lookup("…")` | `new Symbol("…")` | `Bson::Symbol(…)` |
| DBRef | document with `$ref`, `$id`, `$db` | `new DBRef(…)` (document when it has extra fields) | document with `$ref`, `$id`, `$db` |
| null / undefined | `BsonNull.Value` | `null` | `null` (inside `doc!`) |

| Value | Go | C | C++ |
|---|---|---|---|
| ObjectId | `must(bson.ObjectIDFromHex("…"))` | `bson_oid_init_from_string` + `BCON_OID(&oid)` | `bsoncxx::oid{"…"}` |
| Date | `bson.NewDateTimeFromTime(time.Date(…, time.UTC))` | `BCON_DATE_TIME(ms) /* ISO */` | `types::b_date{std::chrono::milliseconds{ms}} /* ISO */` |
| Int32 | `5` (a Go `int` that fits is stored as Int32) | `BCON_INT32(5)` | `5` |
| Double | `1.0`, `math.NaN()`, `math.Copysign(0, -1)` for -0 | `BCON_DOUBLE(1.0)`, `NAN` | `1.0`, `std::numeric_limits<double>::quiet_NaN()` |
| Int64 | `int64(n)` | `BCON_INT64(n)`, `INT64_MIN` | `types::b_int64{n}` |
| Decimal128 | `must(bson.ParseDecimal128("…"))` | `bson_decimal128_from_string` + `BCON_DECIMAL128(&d)` | `types::b_decimal128{bsoncxx::decimal128{"…"}}` |
| UUID / Binary | `bson.Binary{Subtype: n, Data: must(hex.DecodeString("…"))}` | byte array + `BCON_BIN(BSON_SUBTYPE_…, bytes, sizeof bytes)` | byte array + `types::b_binary{binary_sub_type::…, size, bytes}` |
| Timestamp | `bson.Timestamp{T: t, I: i}` | `BCON_TIMESTAMP(t, i)` | `types::b_timestamp{i, t}` (increment first) |
| Regex | ``bson.Regex{Pattern: `…`, Options: "…"}`` | `BCON_REGEX("…", "options")` | `types::b_regex{R"(…)", "options"}` |
| MinKey / MaxKey | `bson.MinKey{}` | `BCON_MINKEY` | `types::b_minkey{}` |
| Code | `bson.JavaScript(…)`, `bson.CodeWithScope{…}` | `BCON_CODE(…)`, `BCON_CODEWSCOPE(…, scope)` | `types::b_code{…}`, `types::b_codewscope{…}` |
| Symbol | `bson.Symbol("…")` | `BCON_SYMBOL("…")` | `types::b_symbol{"…"}` |
| DBRef | document with `$ref`, `$id`, `$db` | document with `$ref`, `$id`, `$db` | document with `$ref`, `$id`, `$db` |
| null / undefined | `nil` | `BCON_NULL` | `types::b_null{}` |

- Where a driver has no direct equivalent, the closest correct form is used: DBRef as a
  document (no DBRef type in the C#, Rust, Go, C and C++ snippets), Decimal128 from its 16
  BSON bytes in Rust (not every `bson` 2.x release parses strings), a Java UUID wrapped in
  `BsonBinary` (a bare `java.util.UUID` needs a UUID representation in the client settings).
- Strings: lone UTF-16 surrogates become U+FFFD (what the driver stores); C and C++ use octal
  escapes for control characters and escape `??` (trigraphs); C# escapes U+0085, U+2028 and
  U+2029, which are line terminators in C# source. Regex patterns use raw or verbatim strings
  when that keeps them readable (Rust `r#"…"#`, C# `@"…"`, Go backticks, C++ `R"(…)"`).

## Translations

- `results:code.language` — label of the language control.
- `results:code.label` — accessible name of the code block, with `{language}`.
- `results:code.comment.connectionString` and `results:code.comment.invalidField` (ICU
  `select` on the field) — comments written into the generated code, in the UI language.
- Language names (MongoDB Shell, Node.js, Python, PHP, C#, Java, Rust, Go, C, C++) are
  product names and stay untranslated.

## Safety

- Read-only: the code is generated locally and never run.
- No secrets: the generated code never contains the connection string, host or credentials.

## Data and compatibility

- BSON types are preserved as described above.
- No new settings or files; the chosen language lives in memory for the session.
- Targets: `mongodb` Node.js driver 6+, PyMongo 4.3+ (`DatetimeMS`), `mongodb/mongodb` 1.x
  with the `mongodb` extension 1.20+ (public `Int64` constructor), `MongoDB.Driver` 2.x/3.x
  on .NET 5+ (`Convert.FromHexString`), `mongodb-driver-sync` 4+, the `mongodb` crate 3.x with
  `bson` 2.x and Tokio, `go.mongodb.org/mongo-driver/v2` with Go 1.18+ (generics), libmongoc
  1.x/2.x, mongocxx 3.x/4.x (C++17).

## Implementation notes

- `src/shared/query/code/`: `common.ts` (field parsing, pretty-printer, BSON helpers),
  `node.ts`, `python.ts`, `php.ts`, `csharp.ts`, `java.ts`, `rust.ts`, `go.ts`, `c.ts`,
  `cpp.ts`, and `index.ts` with `buildFindCode(language, target, query, comments)`. Fields
  are parsed with `parseShellField` (the same parser that runs the query).
- `QueryCodeView.tsx`: language select (in-memory zustand store), Copy code, `CodeBlock`
  with the highlighting language.
- `src/renderer/src/lib/highlight/tokenize.ts` highlights C#, Java, Rust, Go, C and C++:
  keywords, strings (Rust raw strings, C# verbatim and interpolated strings, C++ raw strings,
  Go raw strings, Java text blocks), character literals, numbers with type suffixes, comments,
  Rust macros (`doc!`), C/C++ preprocessor directives and the drivers' BSON names
  (`BsonInt64`, `b_date`, `BCON_INT32`…).

## Tests

Unit tests in `src/shared/query/code/*.test.ts` with explicit expected strings: a complete
program per language, options, escaping of names, invalid fields, line wrapping, imports,
every BSON type per language and the translated comments. Tokenizer tests per highlighted
language in `src/renderer/src/lib/highlight/tokenize.test.ts`.

## Alternatives considered

- Generating code with a template per language from the shell text: rejected, it cannot keep
  BSON types reliably.
- Saving the language in the settings: not needed for a view preference; a session-wide
  choice keeps the settings file unchanged.

## Changelog

- 2026-12-15 — first version (@mongrove-maintainers)
- 2026-12-15 — C#, Java, Rust, Go, C and C++; the language control becomes a select
  (@mongrove-maintainers)
