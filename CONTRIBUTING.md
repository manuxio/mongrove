# Contributing to Mongrove

Thanks for helping. This page explains how to propose changes so they can be reviewed
and merged quickly.

## Ways to contribute

- **Report a bug**: open an issue with the *Bug report* form.
- **Report a vulnerability**: privately, never in a public issue; see [SECURITY.md](SECURITY.md).
- **Suggest a feature**: open an issue with the *Feature request* form, or go straight to
  a pull request with a feature file (see below).
- **Send code**: fixes, features, tests, documentation.

## Every feature has a feature file

New features, and changes to how an existing feature behaves, are documented in
[`features/`](features/README.md): one Markdown file per feature, written from
[`features/_TEMPLATE.md`](features/_TEMPLATE.md).

A feature pull request contains **both**:

1. the patch (code and tests), and
2. the feature file `features/<feature-slug>.md` (new, or updated with a Changelog line).

You can also open a pull request with **only** the feature file (`status: proposed`) to
agree on the design before writing code.

The CI check `feature-doc` fails when a pull request whose title starts with `feat`
changes code under `src/` without touching `features/`.

Bug fixes that restore documented behaviour do not need a feature file.

## Language

All Markdown documents (`*.md`), feature files, issues, pull requests, commit messages and
code comments are written in **English**, so everyone can read them. Other languages live
only in the translation files under `src/shared/locales/`.

## Translations

Mongrove is translated into several languages. English (`src/shared/locales/en/`) is the
source; every other language has a folder with the same files and keys.

- **No user-visible text in code**: components, menus, dialogs, `aria-label`s and error
  messages use translation keys (`t('query.run')`). A lint rule rejects literal text in JSX.
- When you add or change a key in English, add it to every other language too. If you cannot
  translate it, copy the English text and add the key to that language's `_todo.json`, so
  translators can find it.
- Plurals and variables use ICU message format: `{count, plural, one {# document} other {# documents}}`.
- Dates and numbers are formatted with `Intl`, never by hand.
- **Adding a language**: copy `src/shared/locales/en/` to `src/shared/locales/<code>/`
  (for example `de`, `pt-BR`), translate the values (never the keys), add the language to
  `src/shared/locales/index.ts`, and open a pull request titled `feat(i18n): add <language>`.
  No feature file is needed for a new language.
- `npm test` fails if a language has missing or extra keys compared with English.

## Development setup

Requirements: Node.js 20 or newer, Git.

```bash
git clone https://github.com/manuxio/mongrove.git
cd mongrove
npm install
npm run dev
```

Before you push:

```bash
npm run typecheck
npm run lint
npm test
```

Tests start an in-memory MongoDB (`mongodb-memory-server`); no local server is needed.

## Pull requests

- One topic per pull request.
- Title in [Conventional Commits](https://www.conventionalcommits.org/) form:
  `feat(paste): accept documents separated by commas`,
  `fix(tree): keep expanded nodes after refresh`,
  `docs(features): propose index usage stats`.
- Branch name: `feat/<slug>`, `fix/<short-description>`, `docs/<slug>`.
- Fill in the pull request template checklist.
- UI changes: add before/after screenshots.
- Keep the rules in `CLAUDE.md` / `ARCHITECTURE.md`: no database access from the renderer,
  BSON types preserved end to end, no `eval` on user input, confirmations for destructive
  actions, secrets only through `safeStorage`.

## Labels

Issues and pull requests are labelled by **type** (`bug`, `feature`, `proposal`,
`documentation`, `translation`, `security`, `performance`, `question`), **status**
(`needs-triage`, `accepted`, `in-progress`, `blocked`, `good first issue`, `help wanted`,
`duplicate`, `wontfix`), **area** (`area: query`, `area: mcp`, …, the same names as the
`area` field of feature files) and, when it matters, **platform** (`platform: windows`,
`platform: macos`, `platform: linux`). The full list, with colours and descriptions, is in
[`scripts/setup-labels.ps1`](scripts/setup-labels.ps1); maintainers run it to create or
update the labels.

## Review and merge

- At least one maintainer approval and green CI.
- Maintainers set the feature file's `status` (`implemented`, later `released` with `since`).
- Proposals that are declined are merged with `status: rejected` and the reason, so the
  idea and the discussion stay documented.

## Releases

Maintainers release a version by bumping it in `package.json`, pushing a `v<version>` tag
and publishing the draft GitHub Release the release workflow creates. The full procedure,
local installer builds and the code-signing situation are in
[`docs/releasing.md`](docs/releasing.md).

## Licence

By contributing you agree that your contribution is released under the
[Apache License 2.0](LICENSE), the project licence.
