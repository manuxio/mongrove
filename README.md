<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="build/brand/logo-vertical-dark.svg">
    <img src="build/brand/logo-vertical-light.svg" alt="Mongrove" width="200">
  </picture>
</p>

<p align="center">
  A MongoDB client you self-host for your team, in the browser. Also a desktop app.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/github/license/manuxio/mongrove"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/manuxio/mongrove"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/manuxio/mongrove/badge"></a>
  <a href="ROADMAP.md"><img alt="Status: in development" src="https://img.shields.io/badge/status-in%20development-orange"></a>
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen"></a>
</p>

![A query on a collection, with the result as a tree](docs/screenshots/query.png)

I wanted a MongoDB GUI that I could put on a server and give to colleagues, with each
person seeing only the databases they are allowed to touch, and without everyone keeping
their own copy of the production password. The web tools I found were too small for daily
work, and the desktop ones are single-user. So Mongrove is the same application in two
forms:

- **Server mode**: a Node server (Docker or Kubernetes) that serves the interface to the
  browser. An administrator adds the connections; users sign in (OpenID Connect, or local
  accounts with password and TOTP) and get no access, read, or read and write on each one.
- **Desktop**: the same interface as an Electron app for Windows, macOS and Linux.
  Connections and secrets stay on your computer.

Both include an MCP server, so an AI assistant can query the same connections with the
same permissions as the person using it.

**Status:** early 0.1.x versions. The server image is published; the desktop installers are
not yet, so build those from source. The [roadmap](ROADMAP.md) is implemented and I use it
daily, but few other people have. Try it on test data first.

## Try it

This starts Mongrove in server mode with two demo MongoDB servers:

```bash
git clone https://github.com/manuxio/mongrove.git
cd mongrove
cp deploy/mongrove.env.example deploy/mongrove.env
# put a key in MONGROVE_SECRET_KEY:  openssl rand -base64 32
docker compose -f deploy/docker-compose.yml up --build
```

Without cloning, the image is published as `ghcr.io/manuxio/mongrove` (amd64 and arm64,
with signed provenance): see [Published image](deploy/README.md#published-image).

Read the setup code with `docker compose -f deploy/docker-compose.yml logs mongrove`, open
<http://localhost:8080/auth/login>, set up the administrator (`admin`, with a password and
an authenticator app), and add `mongo-ro:27017` and `mongo-rw:27017` under
**Administration**.

The demo uses local accounts (`MONGROVE_AUTH=local`) and listens on this computer only. See
[deploy/README.md](deploy/README.md) for the simulated sign-in of quick demos, OpenID
Connect (Keycloak, Entra ID, Okta, Auth0, Google) and Kubernetes.

For the desktop app, build an installer from source ([docs/releasing.md](docs/releasing.md)).

## What it does

**Querying**

- Filter, projection, sort, skip and limit, with results as a tree or a table
- [Field autocompletion](features/field-autocompletion.md) from sampled documents
- [Aggregation editor](features/aggregation-editor.md): reorder, disable and preview each stage
- [SmartShell](features/smartshell.md), built on mongosh
- [Visual explain](features/visual-explain.md) that flags slow stages, and [index suggestions](features/index-suggestions.md)
- [Charts](features/query-charts.md) on query and aggregation results, with [auto-refresh](features/auto-refresh.md)
- Document totals are [counted only when you ask](features/manual-count.md), never on their own
- [Saved queries](features/saved-queries.md) and [history](features/query-history.md)
- [Query code](features/query-code-languages.md) for Node.js, Python, PHP, C#, Java, Rust, Go, C and C++

**Editing**

- [Document editor](features/document-editing.md) that keeps BSON types and shows the diff before saving
- [Bulk update and delete](features/bulk-changes.md) with a preview of the affected documents
- [Import and export](features/import-export.md): JSON, JSON Lines, CSV, BSON, Excel export, gzip and zip
- [Paste documents](features/paste-documents.md) from the clipboard

**Administration**

- [Indexes](features/indexes.md) with usage statistics and builds in progress
- [Database and collection statistics](features/database-statistics.md) and [schema analysis](features/schema-analysis.md) on a sample
- Create, rename and drop [databases and collections](features/database-management.md); validation rules
- [Server status](features/server-status.md) and running operations, [profiler](features/profiler.md)
- MongoDB [users and roles](features/users-and-roles.md)
- [GridFS](features/gridfs.md) browsing

**Connections**

- Direct, replica set or URI; TLS; SSH tunnels with [host key verification](features/ssh-host-keys.md)
- SCRAM, X.509, LDAP, Kerberos, AWS IAM and OIDC [authentication](features/auth-mechanisms.md)
- [Import](features/connection-import-export.md) of connection lists, including from Studio 3T
- Environment label, colour and warning bar per connection
- Read-only by default, unlocked one tab at a time
- Optional typed confirmation for deletes and drops

The full list, one file per feature, is in [features/](features/README.md).

| | |
|---|---|
| ![Aggregation editor](docs/screenshots/aggregation.png)<br>Aggregation editor, with the output of each stage | ![Chart](docs/screenshots/chart.png)<br>Chart on a query result |
| ![Explain](docs/screenshots/explain.png)<br>Explain, with a suggested index | ![Server status](docs/screenshots/server-status.png)<br>Server status on a production connection |
| ![Access](docs/screenshots/access.png)<br>Access per user and group, in server mode | |

Screenshots of the demo data from the compose file above.

## MCP server

Off by default. An administrator turns it on, picks which connections and databases are
visible to MCP clients, and whether they are read-only. A client then acts as the user who
connected it and never gets more than that user has. Writes are held until the user
confirms them in an open Mongrove tab, and every call is logged.

```bash
claude mcp add --transport http mongrove https://mongrove.example.com/mcp
```

OAuth needs HTTPS. Personal tokens and the configuration for other clients are in
[deploy/README.md](deploy/README.md#mcp-server); the design is in
[features/mcp-server.md](features/mcp-server.md).

## Things to know before running it for real

- Don't expose it to the internet. Put it behind a VPN or an authenticating proxy.
- Mongrove decides who sees a connection, but the MongoDB user behind that connection is
  the only hard limit on what can be done with it. This matters most for SmartShell, which
  runs user code on the server: nobody has it unless an admin grants it, and connections
  reachable from it should use a MongoDB user with only the roles needed.
- Back up the data folder together with `MONGROVE_SECRET_KEY`. Without the key the stored
  connection passwords can't be read.
- Server mode runs as one replica by default. For more, keep its state in a MongoDB
  database and turn on sticky sessions at the ingress: see
  [features/server-replicas.md](features/server-replicas.md).
- It only speaks MongoDB.

## Development

Node.js 20 or later.

```bash
npm install
npm run dev            # desktop app
npm test               # Vitest, against an in-memory MongoDB
npm run build:server   # server mode: out/server and out/web
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains the structure, [PROJECT.md](PROJECT.md) the
intended behaviour, and [CONTRIBUTING.md](CONTRIBUTING.md) how to send changes.
[CLAUDE.md](CLAUDE.md) has the rules for AI coding agents.

## Name and licence

Mongo + mangrove: a tree with tangled roots, like the tree view of your data.

[Apache License 2.0](LICENSE). If Mongrove saves you time, you can
[buy me a coffee](https://buymeacoffee.com/manuxio).
