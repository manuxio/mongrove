---
title: Settings window and accent colour
slug: settings
status: implemented
area: settings
authors: ["@mongrove-maintainers"]
created: 2026-12-15
since:
issue:
pr:
superseded_by:
---

# Settings window and accent colour

## Summary

A general Settings window that groups every user preference of Mongrove, and a choice of
accent colour (eight presets) for the interface. Every change is saved at once and applied
live, without restart.

## Problem

Until now the only preferences were the language and the theme, with no place to change
them besides the top-bar theme toggle. Users want to pick the interface colour and to set
the defaults of new query tabs (results view, page size, timeout, background count)
instead of changing them in every tab.

## User experience

- **Opening:** the gear button on the right of the top bar (next to the theme toggle), or
  **Ctrl+,** (**Cmd+,** on macOS) from anywhere in the window. Other parts of the app (the
  application menu, later) open it through `useSettingsDialog().open(section?)`.
- **Layout** (mockup `docs/mockups/13-settings.png`): a large modal; on the left the list of
  sections (vertical tabs, arrow keys move between them), on the right the settings of the
  selected section, each as a row with label and hint on the left and the control on the
  right. Rows wrap to one column on narrow windows; labels wrap instead of being clipped.
  The window reopens on the last section shown. Esc or the close button closes it.
- **Sections:**
  - **Appearance**
    - *Language* — select: "System (English)" (the language the OS locale resolves to),
      then each language named in its own language. Hint: applies right away.
    - *Theme* — segmented control System / Dark / Light.
    - *Accent colour* — eight swatches with their names (Green, Teal, Blue, Indigo, Purple,
      Pink, Orange, Amber); the selected one shows a check mark. It is a radio group: Tab
      enters it, arrow keys move and select. The swatch shows the preset's colour in the
      current theme.
    - *Interface text size* — select 12 px / 13 px (default) / 14 px.
  - **Queries and results** (defaults of new query tabs)
    - *Default results view* — Tree / Table.
    - *Documents per page* — 10, 20, 50 (default), 100, 200, 500, 1000.
    - *Query timeout* — No timeout, 5 s, 15 s, 30 s, 60 s (default), 2 min, 5 min. Hint
      "Sent as maxTimeMS".
    - *Count all matching documents* — switch "In the background" (default on), hint "Can
      be slow on large collections".
  - **Connections**
    - *When reconnecting, reopen the last tabs* — Ask (default) / Always / Never. Hint:
      tabs of a disconnected connection are remembered and offered again on reconnect.
  - **About Mongrove** — logo, version, credits, project links and licence, the update
    check (desktop) and technical details with Copy (from `app.getInfo`); see
    `features/branding.md` and `features/update-check.md`.
- While settings are loading the content shows a loading text.

## Behaviour details

- Every control saves immediately through `settings:set`; the renderer applies the value
  at once and main confirms it with `settings:changed`, which every window receives (a
  change in one window shows up in the others).
- **Accent colour** overrides the accent tokens of `app/styles.css` (`--mg-accent`,
  `--mg-accent-hover`, `--mg-accent-fg`, `--mg-accent-subtle`, `--mg-accent-text`,
  `--mg-focus`) for both themes. Green is the original palette. Environment colours
  (production red, …), status colours and the workspace tint are separate tokens and are
  not affected.
- Every preset × theme meets WCAG 2.x AA: accent-fg on accent and accent-hover >= 4.5:1;
  accent-text on surface, surface-muted, panel and accent-subtle >= 4.5:1; focus ring
  against surface >= 3:1.
- **Interface text size** sets the root font size (12/13, 100 %, 14/13 of the default);
  every text size and spacing is in rem, so the whole interface scales together.
- The query defaults apply to tabs opened after the change; open tabs keep their values.
- Sections from the mockup without implemented settings (Editor, Safety, Keyboard
  shortcuts, Data and storage, density, code font, history size, update check, data
  folder) are not shown yet; they will be added with their features.

## Translations

All texts are in the `settings` namespace (`src/shared/locales/{en,it}/settings.json`):
`nav.*`, `language.*`, `theme.*`, `accent.label|hint|names.*`, `uiScale.*`,
`query.defaultView|pageSize|timeout|count.*`, `reconnect.restoreTabs.*`, `about.*`, and
`open` (gear button). Durations and numbers use ICU plurals / `number`. Language names are
shown in their own language. `maxTimeMS` stays untranslated (MongoDB option name).

## Safety

No data is read or changed on any server. The query timeout limits server load: the
default sends `maxTimeMS: 60000`; "No timeout" sends none.

## Data and compatibility

`userData/settings.json` gains these fields (defaults in brackets):

```ts
accent: 'green' | 'teal' | 'blue' | 'indigo' | 'purple' | 'pink' | 'orange' | 'amber' // green
uiScale: 'small' | 'default' | 'large'                                               // default
query: {
  defaultView: 'tree' | 'table'                       // tree
  pageSize: 10 | 20 | 50 | 100 | 200 | 500 | 1000     // 50
  defaultTimeoutMs: 0 | 5000 | 15000 | 30000 | 60000 | 120000 | 300000 // 60000, 0 = none
  countInBackground: boolean                          // true
}
reconnect: { restoreTabs: 'ask' | 'always' | 'never' } // ask
```

- Validation in main: every missing or invalid field (nested ones included) falls back to
  its own default; unknown keys are dropped. Files written by older versions load with
  defaults for the new fields; no migration is needed.
- Patches merge nested groups (`query`, `reconnect`) field by field; invalid fields of a
  patch are ignored.

## Implementation notes

- `src/shared/types/settings.ts`: `Settings`, `SettingsPatch`, option lists, defaults.
- `src/main/services/settings/settings-validation.ts`: per-field validation, nested merge.
- `src/renderer/src/app/accents.ts`: presets and the CSS that applies them;
  `app/theme.ts` applies accent and text size live (a `<style>` element and a root
  font-size variable).
- `src/renderer/src/features/settings/`: `SettingsDialog`, sections, `useSettingsDialog`
  (open state), `useSettingsStore` (renderer copy of the settings), Ctrl+, shortcut.

## Tests

- Main: validation of every field and value, invalid nested fields, old files without the
  new fields, nested patch merge, no change notification for no-op patches, IPC patch
  validation.
- Renderer: WCAG contrast of every accent preset × theme against the surfaces parsed from
  `styles.css`; green matches the stylesheet defaults; dialog and settings stores.

## Changelog

- 2026-12-15 — first version: Settings window (Appearance, Queries and results,
  Connections, About), accent colour presets, interface text size, query defaults,
  reconnect tab restore.
- 2026-12-15 — a global "Connection colour in the workspace" setting was tried and moved
  to each connection (see `features/connections-and-querying.md`); a `workspaceColor` field
  left in `settings.json` is ignored.
- 2026-12-16 — new `updates` group (`checkAutomatically`, `skippedVersion`, `lastCheckAt`)
  for the update check, validated field by field like the other groups; Settings › About
  gets "Check for updates" and "Check for updates automatically" in the desktop app (see
  `features/update-check.md`).
