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
    - *Connection colour in the workspace* — how the active tab's connection colour shows
      in the workspace, for connections with "Show this colour in the workspace" on (the
      per-connection switch decides *whether*, this setting decides *how*). Segmented
      control None / Line (default) / Border / Tint, a *Tint strength* slider (0–40 %,
      step 2, default 12 %, value shown next to it; enabled only for Tint) and a hint
      saying which connections it applies to and that the warning bar is set per
      connection. Below, a **live preview**: a small mock window (top bar, sidebar, tab
      strip with an active tab, content, status bar) drawn in the current theme with the
      same tokens and mixing as the real chrome, in a colour picked from a row of the
      connection palette swatches. When the tint is capped for readability, a note under
      the preview says "Limited to N% to keep text readable" (N for the current theme and
      the preview colour). Changes apply at once to the real workspace too.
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
  - **About Mongrove** — version and platform (from `app.getInfo`).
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
- **Workspace colour styles** (only when the active tab's connection has a colour and
  "Show this colour in the workspace" on):
  - *None*: nothing is shown in the workspace.
  - *Line*: a 3 px line in the connection colour along the full width of the bottom of
    the top bar (drawn over its bottom border, no layout change). No background changes.
  - *Border*: a 2 px frame in the connection colour around the main area (tab strip and
    tab content), inside the window; it is a real border, so it never covers the
    scrollbars. No background changes.
  - *Tint*: the chrome (top bar, sidebar, tab strip, status bar) is mixed with the colour
    at the chosen strength in both themes, lowered per colour and theme so that every
    chrome text keeps at least 4.5:1 contrast (in the light theme the palette colours cap
    at 15–16 %, in the dark theme at 29–30 %).
  - In every style the tabs keep their top border in their connection colour.
  - Implementation: `data-workspace-color="line|border|tint"` plus `--tint`,
    `--tint-strength-light`, `--tint-strength-dark` on `<html>` (no attribute for None);
    `app/styles.css` turns them into inherited variables used by the parts marked
    `data-workspace-part="top-bar"` and `"main"`. The preview sets the same attribute and
    variables on its mock window, so the nearest scope wins.
- Sections from the mockup without implemented settings (Editor, Safety, Keyboard
  shortcuts, Data and storage, density, code font, history size, update check, data
  folder) are not shown yet; they will be added with their features.

## Translations

All texts are in the `settings` namespace (`src/shared/locales/{en,it}/settings.json`):
`nav.*`, `language.*`, `theme.*`, `accent.label|hint|names.*`, `uiScale.*`,
`query.defaultView|pageSize|timeout|count.*`, `reconnect.restoreTabs.*`,
`workspaceColor.label|hint|styles.*|strength|strengthValue|limited|preview|previewColor|colorOption`,
`about.*`, and `open` (gear button). Percentages use ICU `number, percent`. Durations and numbers use ICU plurals / `number`. Language names are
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
workspaceColor: {
  style: 'none' | 'line' | 'border' | 'tint'           // line
  strength: number // whole percent 0–40, tint only    // 12
}
```

- Validation in main: every missing or invalid field (nested ones included) falls back to
  its own default; unknown keys are dropped. Files written by older versions load with
  defaults for the new fields; no migration is needed.
- Patches merge nested groups (`query`, `reconnect`, `workspaceColor`) field by field;
  invalid fields of a patch are ignored.

## Implementation notes

- `src/shared/types/settings.ts`: `Settings`, `SettingsPatch`, option lists, defaults.
- `src/main/services/settings/settings-validation.ts`: per-field validation, nested merge.
- `src/renderer/src/app/accents.ts`: presets and the CSS that applies them;
  `app/theme.ts` applies accent and text size live (a `<style>` element and a root
  font-size variable).
- `src/renderer/src/features/environment/`: `tint.ts` (strength cap and CSS variables of
  the workspace colour), `useWorkspaceColor` (applies it to `<html>`).
- `src/renderer/src/features/settings/WorkspaceColorSetting.tsx` and
  `WorkspaceColorPreview.tsx`: the Appearance row and its preview.
- `src/renderer/src/features/settings/`: `SettingsDialog`, sections, `useSettingsDialog`
  (open state), `useSettingsStore` (renderer copy of the settings), Ctrl+, shortcut.

## Tests

- Main: validation of every field and value, invalid nested fields, old files without the
  new fields, nested patch merge, no change notification for no-op patches, IPC patch
  validation.
- Renderer: WCAG contrast of every accent preset × theme against the surfaces parsed from
  `styles.css`; green matches the stylesheet defaults; dialog and settings stores;
  workspace colour: styles defined in `styles.css`, requested strength kept when readable,
  capped tint keeps every chrome text >= 4.5:1 for every palette colour × theme, no tint
  strength for Line / Border.
- Main: `workspaceColor` validation (styles, strength range and integers, defaults for old
  files) and nested merge.

## Changelog

- 2026-12-15 — first version: Settings window (Appearance, Queries and results,
  Connections, About), accent colour presets, interface text size, query defaults,
  reconnect tab restore.
- 2026-12-15 — "Connection colour in the workspace": None / Line / Border / Tint with a
  user-chosen tint strength and a live preview; the default is now a line instead of the
  whole-chrome tint.
