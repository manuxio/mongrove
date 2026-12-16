# Mongrove

[![License: Apache-2.0](https://img.shields.io/github/license/manuxio/mongrove)](LICENSE)
[![Status: in development](https://img.shields.io/badge/status-in%20development-orange)](ROADMAP.md)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)](#requirements)
[![MCP server built-in](https://img.shields.io/badge/MCP-built--in-6E56CF)](features/mcp-server.md)
[![i18n: en | it](https://img.shields.io/badge/i18n-en%20%7C%20it-blue)](CONTRIBUTING.md#translations)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](CONTRIBUTING.md)
[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/manuxio)

[![Electron](https://img.shields.io/badge/Electron-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)](https://react.dev/)
[![MongoDB](https://img.shields.io/badge/MongoDB-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)

Open-source desktop client for MongoDB with a built-in MCP server (Windows, macOS, Linux).

The name: Mongo + mangrove, a tree with tangled roots, like the tree view of your data, and green like MongoDB.

Status: **in development**. Phases 0 and 1 of the [roadmap](ROADMAP.md) are done (connections, explorer, query tabs, windows and settings); no release has been published yet.

![Querying a collection, tree view](docs/mockups/01-query-tree.png)

## What it will do

- Direct and replica set connections, with authentication, TLS and SSH tunnels
- Tree of connections, databases, collections, indexes and GridFS buckets
- Queries with tree and table views, document editing that keeps exact BSON types
- Stage-by-stage aggregation editor with previews, and SmartShell, built on mongosh
- Query history always within reach
- Copy and paste documents from anywhere
- JSON, CSV and BSON import/export, Excel (.xlsx) export, gzip and zip compression; GridFS browsing with audio playback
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

## Requirements

- Node.js 20 or later

## Support

Mongrove is free and open source. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/manuxio).

## Licence

[Apache License 2.0](LICENSE)
