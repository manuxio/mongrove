## What does this change?

<!-- One or two sentences. Link the issue: "Closes #123". -->

## Type

- [ ] Feature (new or changed behaviour)
- [ ] Bug fix
- [ ] Documentation / feature proposal only
- [ ] Refactoring, build, tests

## Feature file

- [ ] Added `features/<slug>.md` from `features/_TEMPLATE.md`, **or** updated the existing feature file (Changelog section)
- [ ] Added the feature to the index in `features/README.md` (new features only)
- [ ] Not needed: bug fix restoring documented behaviour, or no user-visible change

## Checks

- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass
- [ ] Tests added or updated
- [ ] Destructive actions ask for confirmation and respect read-only / protected connections
- [ ] BSON types are preserved end to end
- [ ] No user-visible text in code: new texts added as translation keys in every language (or listed in `_todo.json`)
- [ ] No secrets in code, logs or test fixtures

## Screenshots

<!-- Before / after, for UI changes. -->
