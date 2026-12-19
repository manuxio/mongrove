---
title: Selected tab styles
slug: tab-styles
status: implemented
area: settings
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Selected tab styles

## Summary

A setting chooses how the selected tab stands out in the tab strip. There are five styles;
the default makes the selected tab a raised card in its connection colour.

## Problem

Every tab used to carry its connection colour as a top bar. On a production connection all
tabs were red on top, and the selected one differed only by a white background and medium
weight on an almost white strip, so it was hard to spot. With tabs from several connections
the coloured bars competed with each other.

## User experience

Settings › Appearance › **Selected tab**, a list with a hint describing the chosen style:

| Style | Look |
|---|---|
| Classic | Every tab shows its connection colour on top (2 px); the selected one is white, medium weight. The look before this feature. |
| Raised card (default) | The strip is recessed (hover colour). Inactive tabs are flat with no colour bar; the selected tab is a card joined to the page, semibold, with a 3 px top bar in its connection colour and a light shadow. |
| Accent underline | No colour bars. The selected tab has a 3 px underline in the accent colour, surface background, semibold. |
| Connection tint | Only the selected tab shows its connection colour: a 3 px top bar and a background tinted with 16 % of the colour over the surface. |
| Inverted | The selected tab is a pill filled with the text colour (text in the surface colour), semibold. |

In every style the environment badge (PROD / TEST / DEV) stays on each tab, so the
connection of an inactive tab is still visible. The change applies at once to every window.

- **Many tabs:** when the tabs do not fit, the mouse wheel over the strip scrolls them
  sideways (a vertical wheel is turned into horizontal scrolling; trackpads scroll as
  usual) and the strip never moves vertically. Arrow buttons (‹ ›) appear at the edges that
  hide tabs and scroll by most of the visible width; they are not in the Tab order, since
  the arrow keys and the list of every tab already reach hidden tabs.

## Behaviour details

- A connection without a colour: Raised and Classic show no bar; Tint uses the accent colour.
- Hover on an inactive tab: hover background and full text colour, in every style.
- The setting is per user (desktop: `settings.json`; server mode: the user's settings).
  Unknown values fall back to the default.

## Translations

`settings` namespace: `tabStyle.label`, `tabStyle.option.<style>`, `tabStyle.hint.<style>`.

## Safety

Display only. The production warning bar under the tabs is unchanged.

## Data and compatibility

New setting `tabStyle` (`classic` | `raised` | `underline` | `tint` | `inverted`), default
`raised`. Settings files without it load with the default.

## Implementation notes

- `TAB_STYLES` and `Settings.tabStyle` in `src/shared/types/settings.ts`; validated in
  `settings-validation.ts`.
- `tabLook(style, active, color)` in `src/renderer/src/features/tabs/TabItem.tsx` returns
  the classes and inline style; `TabStrip` recesses the strip for the Raised style.
- The options were compared on a design board before choosing (light and dark theme, tabs
  of connections with different colours).

## Tests

`sanitizeSettings` accepts every style and replaces unknown ones with the default.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-16 — wheel scrolls the tab strip sideways, scroll arrows at the edges, fixed a few pixels of vertical scrolling of the strip (@manuxio)
- 2026-12-19 — square corners: the Classic, Raised and Tint tabs (and the tab of the workspace colour preview) have straight edges instead of rounded top corners; Inverted keeps its pill (@manuxio)
