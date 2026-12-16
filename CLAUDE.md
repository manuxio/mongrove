# CLAUDE.md

Instructions for agents working on this repository.

## What this is
An Electron desktop client for MongoDB, with the features described in `PROJECT.md` and in `features/`.
Before starting any work, read:
- `PROJECT.md` — what the app must do (source of truth for features)
- `ARCHITECTURE.md` — stack, processes, folder structure, decisions
- `ROADMAP.md` — phases and status; tick items when done
- `docs/mockups/` — UI mockups (PNG images)
- `docs/reference/` (if present) — private reference material, **local only and excluded from git**: never copy names, IPs, data or references to third-party products from it into code, tests, documentation or mockups.
- `features/` — one specification per feature added after PROJECT.md (see `features/README.md`)
- `CONTRIBUTING.md` — pull request rules (open-source project)

## Commands
```bash
npm install
npm run dev          # start in development
npm run typecheck
npm run lint
npm test             # Vitest (uses mongodb-memory-server)
npm run build        # production build
npm run dist:win     # Windows installer (also dist:mac, dist:linux); needs a real node_modules
                     # (not a junction/symlink), see docs/releasing.md for releases
npm run build:server # server mode: Node bundle (out/server) + browser build (out/web)
npm run start:server # run the built server (needs MONGROVE_SECRET_KEY, MONGROVE_AUTH; see deploy/README.md)
```
(Update these if the scripts in `package.json` change.)

## Rules
- **Language: every Markdown document (`*.md`) is ALWAYS written in English**, including
  feature files, changelogs and pull request texts. Code comments are in English too. Only
  the translation files under `src/shared/locales/<language>/` contain other languages.
- **Strict TypeScript**, no `any` unless justified in a comment.
- **No Node or database access from the renderer.** Everything goes through the preload
  (`window.api`) and IPC handlers in main, defined in `src/shared/ipc-contract.ts`.
- **BSON types**: always canonical EJSON over IPC. Never convert ObjectId, Long,
  Decimal128, Date, Binary to JS strings or numbers "for convenience".
- **Query input** parsed with `ejson-shell-parser`; never `eval` or `new Function`
  on user input (code execution happens only in SmartShell, through the mongosh runtime).
- **Destructive operations** (delete, drop, import with drop, `$out`/`$merge`) only after explicit confirmation in the UI.
- **Secrets** (passwords, passphrases, keys) only through `safeStorage`; never in logs, never in plain text on disk.
- Long operations: streaming, progress, cancellable. The interface must never freeze.
- Electron security: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP.
- **i18n**: no user-visible text written in code (components, menus, dialogs, `aria-label`s,
  Mongrove's errors). Every text is a key in `src/shared/locales/en/*.json` with its
  translation in `it/`; plurals and variables in ICU format; dates and numbers with `Intl`.
  When you add a key, always add the Italian translation too.
- Small React components, organised by feature in `src/renderer/src/features/`.
- Every main-process service has unit tests against `mongodb-memory-server`.

## How to work
0. **Every new or changed feature has its file in `features/`**, created from
   `features/_TEMPLATE.md` and updated in the same change as the code (Changelog section).
   Add new features to the index in `features/README.md`. If the feature file already
   exists, the implementation must follow it.
1. Take the next unticked item in `ROADMAP.md` (or the one requested).
2. Implement, add tests, run `typecheck`, `lint`, `test`. Commit and PR titles in
   Conventional Commits format (`feat(area): …`, `fix(area): …`).
3. Tick the item in `ROADMAP.md`. If you change an architectural decision, update `ARCHITECTURE.md`.
4. If a feature is unclear, follow `PROJECT.md`, `features/` and the mockups; if something is
   missing, ask instead of inventing.
