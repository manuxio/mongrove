---
title: UI consistency — design tokens and base components
slug: ui-consistency
status: implemented
area: other
authors: ["@mongrove-maintainers"]
created: 2026-12-15
since:
issue:
pr:
superseded_by:
---

# UI consistency — design tokens and base components

## Summary

One set of design tokens (`src/renderer/src/app/styles.css`) and one set of base components
(`src/renderer/src/components/ui/`) that every screen is built from, so that controls,
dialogs, badges, menus, toolbars and states look and behave the same everywhere. This file
is the rule book for future UI work.

## Problem

Before this change every feature styled its own controls: five control heights in one
toolbar, inputs that turned green while invalid, colour overrides on buttons that silently
lost to the variant colour (a white "Delete…", an unreadable `Ctrl ↵` in Run), a
hand-made modal next to the shared dialog, three badge styles in one tree row, menus on two
different surfaces, light native scrollbars in the dark theme, and a result toolbar that
kept "Documents 1 to 50 of 250" while a new query was running or had failed.

## User experience

Nothing new to learn: the same things look the same.

- Every button, input, select and segmented control is 32 px tall (28 px in dense spots);
  dialogs have one header (title, actions, close), a body and a footer; tabs inside a
  dialog no longer change its height.
- An invalid field stays red while focused; its message is under it.
- Red always means danger: one red per theme, a solid red only on the button that confirms
  a destructive action.
- A round dot is the state of a connection (green connected, amber connecting or lost, red
  error, grey closed); a small square is the connection's colour.
- Every empty, running and failed panel shows an icon, a title and, where useful, a
  message, details and actions.
- While a query runs or after it failed, the result toolbar shows no range, no count and
  no timing of the previous result.

## Behaviour details — the rules

### Tokens (`app/styles.css`)

| Token | Utility | Use |
|---|---|---|
| `--spacing-control` (32 px) | `h-control`, `min-h-control`, `size-control` | default height of every control |
| `--spacing-control-sm` (28 px) | `h-control-sm`, … | dense toolbars, secondary actions |
| `--spacing-control-xs` (20 px) | `size-control-xs` | icon buttons inside tabs and chips |
| `--spacing-badge` (18 px) | `h-badge` | badges |
| `--spacing-row` (32 px; compact 28 px) | `h-row` | list rows (Settings › Density) |
| `--spacing-row-y` (6 px; compact 4 px) | `py-row-y` | vertical padding of table cells and headers (Settings › Density) |
| `--radius-control` (6 px) | `rounded-control` | controls, list rows |
| `--radius-chip` (4 px) | `rounded-chip` | badges, key hints, menu items |
| `--radius-panel` (8 px) | `rounded-panel` | dialogs, menus, panels |
| `--text-ui-xs` / `ui-sm` / `ui` / `ui-lg` / `title` | `text-*` | 11 / 12 / 13 (body) / 15 / 16 px |
| `--font-sans`, `--font-mono` | `font-sans`, `font-mono` | Inter and JetBrains Mono, bundled; Settings › Code font overrides `--font-mono` |
| `--text-code` (= `text-ui`) | `text-code` | code editors; Settings › Code font size overrides it |
| `danger` | `text-danger`, `border-danger` | error text, invalid fields, danger outlines |
| `danger-solid`, `danger-solid-fg` | `bg-danger-solid` | only the button that confirms a destructive action |
| `popover` | `bg-popover` | every menu and drop-down |
| `overlay` | `bg-overlay` | dialog backdrop (a nested dialog adds only a light one) |
| `syntax-objectid` / `string` / `number` / `boolean` / `other` | `text-syntax-*` | BSON value colours |

Rules:

- **Colours come from tokens only.** No raw palette colours (`neutral-*`, `bg-black/50`,
  hex values) in components. The only exceptions are the small mock window of the
  workspace-colour preview and user-chosen connection colours.
- **Heights**: controls `h-control` (default) or `h-control-sm`; toolbars are at least
  40 px (`Toolbar`); text buttons use `min-h-*` so long translations can wrap.
- **Spacing**: 4 / 8 / 12 / 16 / 24 px. Page inset 16 px (breadcrumb, query view), dialog
  body 20 × 16 px, label to control 4 px, between fields 16 px, between toolbar groups
  12 px, inside a group 4 px.
- **Focus**: a 2 px ring on every control (`:focus-visible` outline for buttons, border +
  1 px ring for fields). Composite widgets (tree, connection list) show focus on the
  selected row, not around the panel.
- **Invalid beats focus**: a field with `aria-invalid="true"` stays red while focused.
- **Disabled**: `opacity-40` with a not-allowed cursor, applied to the whole control
  (both halves of a split button).
- **Selection**: selected rows use `bg-accent-subtle` with normal text colour.
- **Text**: sentence case everywhere except native OS menus and uppercase section labels;
  monospaced only for data (values, hosts, paths, query text), placeholders always sans.
- **Scrollbars**: thin and themed in both themes (`scrollbar-width` / `scrollbar-color`).
- **Selection of text**: the chrome is not selectable; data, code and errors are
  (`select-text`).

### Base components (`components/ui/`)

| Component | Rule |
|---|---|
| `Button` | variants `primary`, `secondary`, `ghost`, `subtle` (Cancel/Discard), `danger` (confirm destructive), `danger-outline` (Stop), `danger-ghost` (Delete… that asks first), `on-color` (on the warning bar), `link`; sizes `sm`/`md`. **Never override its colours with `className`**: add a variant. Buttons next to a field are `secondary`. |
| `IconButton` | sizes `xs` (20), `sm` (28), `md` (32); always has a label (also the tooltip). |
| `Field`, `FieldHint`, `FieldError` | label above, hint and error below; gives the control its `id`, `aria-describedby` and a `labelId` for controls that need `aria-labelledby`. |
| `Input`, `Textarea`, `fieldClass` | the `.mg-field` look (height, border, focus ring, invalid state). |
| `TextField` | `Field` + `Input`. |
| `TypedConfirmationField` | every typed confirmation (drop, rename over an existing collection, import with drop, bulk changes, `ConfirmDialog`'s `typedConfirmation`): the translated instruction "Type this to confirm:", then the text to type in a selectable code-styled chip (monospaced, bordered, `bg-surface-muted`), outside the sentence, then a monospaced field named by both (`aria-labelledby`). |
| `Select`, `NativeSelect` | native select with the field look and a themed chevron. |
| `SearchField` | search input with magnifier and optional `Kbd`. |
| `SegmentedControl` | control height, natural width (never stretched), `sm`/`md`. |
| `Kbd` | key hint; `tone="inherit"` inside coloured controls. |
| `SplitButton` | primary action with a menu half; disabling disables both halves. |
| `Dialog`, `DialogBody`, `DialogFooter`, `DialogForm`, `DIALOG_TAB_LIST`, `DIALOG_TAB` | the only modal. Header with title, description, `headerActions` and close; `DialogBody fixedHeight` for dialogs with tabs; `DialogFooter start={…}` for secondary actions and status on the left, Cancel then the primary action on the right. |
| `Badge`, `StatusDot`, `ColorSwatch` | one badge style (tone × `strong` for environments); round dot = state, square = connection colour. |
| `MENU_CONTENT`, `MENU_ITEM`, `MENU_SEPARATOR`, `MENU_LABEL` | classes for every Radix drop-down and context menu; no bold items. |
| `Toolbar`, `ToolbarGroup`, `ToolbarSpacer` | every bar of controls. |
| `EmptyState` | icon (required) in a `neutral` / `accent` / `warning` (connection lost) / `danger` circle, title, message (text, or text with code-styled names), children (details, actions). |
| `InlineStatus` | one line of feedback with an icon (`busy` shows a spinner): test results, form-level errors. |
| `CodeBlock` | read-only code and server messages. |
| `icons.tsx` | icons shared by several features (close, chevrons, alert, lock, spinner, …). |

## Translations

No new keys. Italian leftovers translated: *Read preference* → *Preferenza di lettura*,
*Timeout (ms)* → *Tempo massimo (ms)* (and the related hints).

## Safety

No change to what needs confirmation. The text to type is set apart from the instruction,
so a name that looks like words (`to`, `delete me`) is never read as part of the sentence;
it can be selected and copied from the chip. The destructive confirm button keeps the solid red,
the action that opens the confirmation (Delete…) is a red ghost button, Stop is a red
outline.

## Data and compatibility

No data or settings change. Fonts are bundled (`@fontsource-variable/inter`,
`@fontsource-variable/jetbrains-mono`); the CSP already allows `font-src 'self'`.

## Implementation notes

- Tokens live in `app/styles.css` (`@theme` for scales, `:root` / `.dark` for colours).
  `features/environment/tint.ts` mirrors the chrome text colours and is checked against the
  CSS by a test.
- The `.mg-field` rule is plain CSS in `@layer components`, so "invalid beats focus" does
  not depend on utility ordering.
- New dependencies: `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`
  (local font files instead of whatever the OS has).

## Tests

Existing unit tests cover the tokens mirrored in `tint.ts` (contrast of every chrome text on
the tinted chrome). The visual result was checked with screenshots of every main screen in
both themes.

## Changelog

- 2026-12-15 — first version: design tokens, base components and the rules above; every
  screen migrated to them (@mongrove-maintainers)
- 2026-12-16 — density tokens (`h-row`, `py-row-y`, switched by `data-density`) and the
  `text-code` token; virtualized rows use `rowHeight()` (`app/density.ts`)
- 2026-12-16 — `EmptyState` `warning` tone and rich messages, `StatusDot` `lost` state, `WifiOffIcon` (features/error-states.md) (@mongrove-maintainers)
- 2026-12-17 — workspace tint: vivid layer colour, multiplied in the light theme, so red and
  orange are told apart (see `connections-and-querying.md`); `TypedConfirmationField` shows
  the text to type in a code-styled chip outside the translated sentence (keys
  `ui:confirm.typeLabel`; `ui:confirm.typeToConfirm`, `databaseAdmin:drop.typeToConfirm` and
  `importExport:import.typeToConfirm` removed) (@manuxio)
