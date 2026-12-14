# Mongrove

Open-source desktop client for MongoDB (Windows, macOS, Linux).

The name: Mongo + mangrove, a tree with tangled roots, like the tree view of your data, and green like MongoDB.

Status: **design phase**. The specification, roadmap and UI mockups are ready; the code has not been written yet.

![Querying a collection, tree view](docs/mockups/01-query-tree.png)

## What it will do

- Direct and replica set connections, with authentication, TLS and SSH tunnels
- Tree of connections, databases, collections, indexes and GridFS buckets
- Queries with tree and table views, document editing that keeps exact BSON types
- Stage-by-stage aggregation editor with previews, and SmartShell, built on mongosh
- Query history always within reach
- Copy and paste documents from anywhere
- JSON, CSV and BSON import/export; GridFS browsing with audio playback
- Users and roles, server status and running operations
- Protection for production environments: per-connection colour, warning bar, read-only mode
- Built-in MCP server for AI assistants, with per-connection and per-database permissions and confirmation of every write
- Multilingual interface (English and Italian to start)

## Mockups

| | |
|---|---|
| ![Query, table view](docs/mockups/02-query-table-light.png) | ![Aggregation editor](docs/mockups/03-aggregation.png) |
| ![SmartShell](docs/mockups/07-smartshell.png) | ![Production connection](docs/mockups/15-production-connection.png) |
| ![Server status](docs/mockups/06-server-status.png) | ![Users and roles](docs/mockups/05-users-roles.png) |
| ![MCP settings](docs/mockups/17-mcp-settings.png) | ![MCP write confirmation](docs/mockups/18-mcp-confirm.png) |

All screens: [docs/mockups/](docs/mockups/).

## Documents

- [PROJECT.md](PROJECT.md): features
- [ARCHITECTURE.md](ARCHITECTURE.md): stack and structure
- [ROADMAP.md](ROADMAP.md): development phases
- [features/](features/README.md): one specification per added feature
- [CONTRIBUTING.md](CONTRIBUTING.md): how to contribute
- [CLAUDE.md](CLAUDE.md): instructions for AI coding agents

PROJECT.md, ARCHITECTURE.md, ROADMAP.md and CLAUDE.md are currently written in Italian.

## Requirements

- Node.js 20 or later

## Licence

[Apache License 2.0](LICENSE)
