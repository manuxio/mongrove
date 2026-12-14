---
title: Short name of the feature
slug: short-name-of-the-feature        # same as the file name, without .md
status: proposed                       # proposed | accepted | implemented | released | rejected | superseded
area: query                            # connections | explorer | query | results | documents | aggregation | shell | history | import-export | gridfs | users | server-status | safety | settings | mcp | i18n | other
authors: ["@your-github-handle"]
created: YYYY-MM-DD
since:                                  # release version, filled in by maintainers
issue:                                  # link to the issue, if any
pr:                                     # link to the pull request
superseded_by:                          # slug of the replacing feature, if superseded
---

# Short name of the feature

## Summary

One or two sentences: what the feature does, for whom.

## Problem

What is hard or impossible today? A concrete example helps more than a general statement.

## User experience

How the user finds and uses the feature, step by step.

- Where it appears (toolbar, tree context menu, settings, …).
- Keyboard shortcuts.
- What the user sees: describe the UI; add screenshots or mockups in
  `features/assets/<slug>/` if you have them.
- Empty, loading and error states.

## Behaviour details

Precise rules, edge cases and limits. Write them so a tester can check them one by one.

## Translations

New interface texts and their translation keys. Any text that must stay untranslated
(MongoDB operators, BSON type names) and why.

## Safety

- Can it change or delete data? How is the user asked to confirm?
- How does it behave on connections marked as protected (production tint, warning bar,
  read-only by default, typed confirmation)?
- Can it put load on the server (full collection scans, large transfers)? How is that limited?

## Data and compatibility

- BSON types: how are they preserved?
- New settings, new files in the app data folder, migrations of existing data.
- Minimum MongoDB server version, if any.

## Implementation notes

Short. Which parts change (main process services, IPC contract, renderer features),
new dependencies and why they are needed.

## Tests

What is covered by unit tests (against `mongodb-memory-server`) and what by end-to-end tests.

## Alternatives considered

Other designs and why this one was chosen.

## Open questions

Points still to decide. Remove the section when empty.

## Changelog

- YYYY-MM-DD — first version (@your-github-handle)
