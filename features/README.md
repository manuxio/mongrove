# Feature specs

Every user-visible feature of Mongrove is described by one Markdown file in this folder.
A feature file is the contract between the person proposing a feature, the reviewers and
the code: if it is not described here, it is not part of Mongrove.

`PROJECT.md` describes the original scope of the project. Everything added after that
lives here, one file per feature.

## How to propose a feature

1. **Optional but recommended:** open a *Feature request* issue first to check that the idea
   fits the project before you write code.
2. Copy [`_TEMPLATE.md`](_TEMPLATE.md) to `features/<feature-slug>.md`.
   - The slug is short, lowercase, words separated by `-`, e.g. `paste-documents.md`,
     `index-usage-stats.md`. No numbers: they collide when several PRs are open.
3. Fill it in. Keep it about **behaviour** (what the user sees and can do), with only a short
   section on implementation.
4. Open **one pull request** that contains:
   - the code (the patch) **and**
   - the feature file, with `status: implemented`.

   A PR may also contain only the feature file, with `status: proposed`, to discuss a
   design before writing code (an "RFC" PR).
5. Add a line for your feature to the index below.

A PR whose title starts with `feat` (see *Conventional Commits* in `CONTRIBUTING.md`) and
that changes code under `src/` must add or update at least one file in `features/`.
The CI check `feature-doc` enforces this.

## Changing an existing feature

Edit its file in the same PR as the code change and describe the change in the
**Changelog** section at the bottom of the file. Do not create a second file for the same
feature.

## Lifecycle

| Status | Meaning |
|---|---|
| `proposed` | Described, under discussion, no code yet (or code not merged). |
| `accepted` | Maintainers agree it belongs in Mongrove; anyone can implement it. |
| `implemented` | Merged in `main`, not yet in a release. |
| `released` | Shipped; `since` says in which version. |
| `rejected` | Will not be done; the file says why, so the discussion is not repeated. |
| `superseded` | Replaced by another feature (`superseded_by`). |

Maintainers update `status` and `since` when they merge and release.

## Index

| Feature | Status | Area |
|---|---|---|
| [Paste documents](paste-documents.md) | implemented | documents |
| [MCP server](mcp-server.md) | implemented | mcp |
| [Connections, explorer tree and collection queries](connections-and-querying.md) | implemented | connections |
| [Settings window and accent colour](settings.md) | implemented | settings |
| [Update check](update-check.md) | implemented | settings |
| [UI consistency — design tokens and base components](ui-consistency.md) | implemented | other |
| [Server mode (Docker / Kubernetes)](server-mode.md) | implemented | other |
| [Helm chart for production clusters](helm-chart.md) | implemented | other |
| [Branding — logo, app icon, splash screen and About credits](branding.md) | implemented | other |
| [Document editing](document-editing.md) | implemented | documents |
| [Query code in driver languages](query-code-languages.md) | implemented | query |
| [Query history](query-history.md) | implemented | history |
| [Saved queries and default query](saved-queries.md) | implemented | query |
| [Indexes](indexes.md) | implemented | explorer |
| [Field name autocompletion](field-autocompletion.md) | implemented | query |
| [Databases and collections](database-management.md) | implemented | explorer |
| [Bulk changes with a change builder, diff preview and typed confirmation](bulk-changes.md) | implemented | documents |
| [Command palette](command-palette.md) | implemented | other |
| [Aggregation editor](aggregation-editor.md) | implemented | aggregation |
| [Selected tab styles](tab-styles.md) | implemented | settings |
| [SmartShell](smartshell.md) | implemented | shell |
| [Tab close actions](tab-close-actions.md) | implemented | other |
| [The tree follows the selected tab](tree-follows-tab.md) | implemented | explorer |
| [Users and roles](users-and-roles.md) | implemented | users |
| [Import and export with background jobs](import-export.md) | implemented | import-export |
| [GridFS buckets](gridfs.md) | implemented | gridfs |
| [Server status and current operations](server-status.md) | implemented | server-status |
| [Profiler and slow queries](profiler.md) | implemented | server-status |
| [Index suggestions for collection scans](index-suggestions.md) | implemented | query |
| [Connection import and export](connection-import-export.md) | implemented | connections |
| [Error and waiting states](error-states.md) | implemented | other |
| [Local sign-in with two-factor authentication (server mode)](local-auth.md) | implemented | users |
| [Charts from queries and aggregations](query-charts.md) | implemented | results |
| [Auto-refresh of query, aggregation and chart results](auto-refresh.md) | implemented | results |
| [Document totals counted only on request](manual-count.md) | implemented | query |
| [Large results loaded in groups](progressive-results.md) | implemented | results |
| [Authentication mechanisms (X.509, LDAP, Kerberos, AWS IAM, OIDC)](auth-mechanisms.md) | implemented | connections |
# Feature specs

Every user-visible feature of Mongrove is described by one Markdown file in this folder.
A feature file is the contract between the person proposing a feature, the reviewers and
the code: if it is not described here, it is not part of Mongrove.

`PROJECT.md` describes the original scope of the project. Everything added after that
lives here, one file per feature.

## How to propose a feature

1. **Optional but recommended:** open a *Feature request* issue first to check that the idea
   fits the project before you write code.
2. Copy [`_TEMPLATE.md`](_TEMPLATE.md) to `features/<feature-slug>.md`.
   - The slug is short, lowercase, words separated by `-`, e.g. `paste-documents.md`,
     `index-usage-stats.md`. No numbers: they collide when several PRs are open.
3. Fill it in. Keep it about **behaviour** (what the user sees and can do), with only a short
   section on implementation.
4. Open **one pull request** that contains:
   - the code (the patch) **and**
   - the feature file, with `status: implemented`.

   A PR may also contain only the feature file, with `status: proposed`, to discuss a
   design before writing code (an "RFC" PR).
5. Add a line for your feature to the index below.

A PR whose title starts with `feat` (see *Conventional Commits* in `CONTRIBUTING.md`) and
that changes code under `src/` must add or update at least one file in `features/`.
The CI check `feature-doc` enforces this.

## Changing an existing feature

Edit its file in the same PR as the code change and describe the change in the
**Changelog** section at the bottom of the file. Do not create a second file for the same
feature.

## Lifecycle

| Status | Meaning |
|---|---|
| `proposed` | Described, under discussion, no code yet (or code not merged). |
| `accepted` | Maintainers agree it belongs in Mongrove; anyone can implement it. |
| `implemented` | Merged in `main`, not yet in a release. |
| `released` | Shipped; `since` says in which version. |
| `rejected` | Will not be done; the file says why, so the discussion is not repeated. |
| `superseded` | Replaced by another feature (`superseded_by`). |

Maintainers update `status` and `since` when they merge and release.

## Index

| Feature | Status | Area |
|---|---|---|
| [Paste documents](paste-documents.md) | implemented | documents |
| [MCP server](mcp-server.md) | implemented | mcp |
| [Connections, explorer tree and collection queries](connections-and-querying.md) | implemented | connections |
| [Settings window and accent colour](settings.md) | implemented | settings |
| [Update check](update-check.md) | implemented | settings |
| [UI consistency — design tokens and base components](ui-consistency.md) | implemented | other |
| [Server mode (Docker / Kubernetes)](server-mode.md) | implemented | other |
| [Branding — logo, app icon, splash screen and About credits](branding.md) | implemented | other |
| [Document editing](document-editing.md) | implemented | documents |
| [Query code in driver languages](query-code-languages.md) | implemented | query |
| [Query history](query-history.md) | implemented | history |
| [Saved queries and default query](saved-queries.md) | implemented | query |
| [Indexes](indexes.md) | implemented | explorer |
| [Field name autocompletion](field-autocompletion.md) | implemented | query |
| [Databases and collections](database-management.md) | implemented | explorer |
| [Bulk changes with a change builder, diff preview and typed confirmation](bulk-changes.md) | implemented | documents |
| [Command palette](command-palette.md) | implemented | other |
| [Aggregation editor](aggregation-editor.md) | implemented | aggregation |
| [Selected tab styles](tab-styles.md) | implemented | settings |
| [SmartShell](smartshell.md) | implemented | shell |
| [Tab close actions](tab-close-actions.md) | implemented | other |
| [Users and roles](users-and-roles.md) | implemented | users |
| [Import and export with background jobs](import-export.md) | implemented | import-export |
| [GridFS buckets](gridfs.md) | implemented | gridfs |
| [Server status and current operations](server-status.md) | implemented | server-status |
| [Profiler and slow queries](profiler.md) | implemented | server-status |
| [Index suggestions for collection scans](index-suggestions.md) | implemented | query |
| [Connection import and export](connection-import-export.md) | implemented | connections |
| [Error and waiting states](error-states.md) | implemented | other |
| [Local sign-in with two-factor authentication (server mode)](local-auth.md) | implemented | users |
| [Several server replicas with a shared state database](server-replicas.md) | implemented | other |
| [Charts from queries and aggregations](query-charts.md) | implemented | results |
| [Auto-refresh of query, aggregation and chart results](auto-refresh.md) | implemented | results |
| [Document totals counted only on request](manual-count.md) | implemented | query |
| [Large results loaded in groups](progressive-results.md) | implemented | results |
| [Database and collection statistics](database-statistics.md) | implemented | explorer |
| [Schema analysis](schema-analysis.md) | implemented | explorer |
| [Visual explain](visual-explain.md) | implemented | query |
| [SSH host key verification](ssh-host-keys.md) | implemented | connections |
| [Frameless window with the title bar in the app](frameless-window.md) | implemented | other |
