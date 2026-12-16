---
title: Branding — logo, app icon, splash screen and About credits
slug: branding
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Branding — logo, app icon, splash screen and About credits

## Summary

Mongrove gets its own visual identity: a stylised mangrove (a canopy over an "m"-shaped set of
roots, above a water line) with the MONGROVE wordmark. It is used for the app icon, the
favicon, the top bar, a start-up splash on desktop, a loading screen in the browser and the
About section, which also credits the developer.

## Problem

Until now the app used Electron's default icon, a placeholder favicon and a generic line icon
next to the app name in the top bar; nothing on screen while the app starts; and no credits.

## User experience

- **App icon**: the dark variant of the icon (rounded square, `#151B1E` background) in the
  Windows taskbar and installer, macOS dock and Linux launchers. It is also the window icon on
  Windows and Linux.
- **Favicon** (browser tab, server mode and server pages): the small icon; it follows the
  browser's light or dark colour scheme.
- **Top bar**: the horizontal logo (symbol and wordmark) at the top left, before the toolbar,
  2 rem high (32 px at the default text size). It switches between the light and dark variant
  with the app theme (Settings › Theme, including "System"). The "Workspace colour" preview in
  Settings shows the same logo, smaller.
- **Desktop splash**: when Mongrove starts, a small frameless window (360 × 300 px, centred)
  shows the vertical logo on the theme's background until the first window appears.
- **Browser loading screen** (server mode): the vertical logo, centred, with a slow
  "breathing" fade, until the interface has loaded.
- **About** (Settings › About Mongrove), centred: the vertical logo (larger), "Version
  0.4.0", "Developed by Antonino Emanuele Cappelleri", the project links **Homepage**
  (the GitHub repository), **Report an issue** (its issues) and **Release notes** (its
  releases), and "Licence: Apache-2.0" linking to the licence text. Below, two cards side by
  side (stacked on narrow widths):
  - **Updates** (desktop only): Check for updates, the state, What's new / Download when a
    newer version exists, and "Check for updates automatically" (`features/update-check.md`);
  - **Technical details**: Mongrove version; platform with OS release and CPU architecture
    (desktop) or "Web (server mode)"; Electron, Chrome and Node.js versions (desktop), with a
    **Copy** button that copies them as text for bug reports (the button shows "Copied" and
    the change is announced to screen readers).
  Links open in the system browser on the desktop (the window's link handler only opens
  https URLs) and in a new tab in server mode (`target="_blank"`, `rel="noopener
  noreferrer"`).

## Behaviour details

- Splash:
  - Shown only once, at process start-up, before the services load. Windows opened later
    (File › New window, a second launch of Mongrove, macOS dock click, a dragged-out tab)
    never show it.
  - Theme: the saved Settings › Theme; with "System" (or unreadable settings) the OS
    preference.
  - Closed when the first window is shown (when the session restores several windows: the
    last one opened), but never before 700 ms from opening, so it does not flash. It stays on
    top of the window that appears under it until then.
  - Closed after 20 s in any case, and right away if that window is closed before it is shown.
  - No taskbar entry; it cannot be moved, resized, minimised or maximised.
  - Animation: a 400 ms fade and scale-in, none with "reduce motion".
- Browser loading screen:
  - Static markup inside `#root` in `index.html`; React replaces it when it mounts.
  - Follows `prefers-color-scheme` (the user's saved theme is not known before the app
    loads). Fades in after 200 ms, so a fast start shows only the background; the breathing
    animation is off with `prefers-reduced-motion`.
  - The same markup is in the desktop renderer page, where it is normally covered by the
    splash and gone before the window is shown.
- Logos in the app are the brand SVGs as image files (no font needed: the wordmark is drawn
  as shapes).

## Translations

| Key | English | Italian |
|---|---|---|
| `layout:brand.logoAlt` | Mongrove | Mongrove |
| `settings:about.developedBy` | Developed by {name} | Sviluppato da {name} |
| `settings:about.versionLine` | Version {version} | Versione {version} |
| `settings:about.links.*` | Homepage, Report an issue, Release notes | Sito del progetto, Segnala un problema, Note di rilascio |
| `settings:about.license` | Licence: | Licenza: |
| `settings:about.details.*` | Technical details, Copy, Copied, … | Dettagli tecnici, Copia, Copiato, … |

The developer's name is passed as the `{name}` variable and is not translated. The splash
window title ("Mongrove", never visible: the window has no frame) and the logo images'
wordmark are the product name and are not translated.

## Safety

No data access. The splash window follows the Electron security rules: `contextIsolation`,
`sandbox`, `nodeIntegration: false`, no preload, JavaScript disabled, navigation and new
windows blocked; its page is a data URL with the CSP
`default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'`. The browser loading screen
uses only an inline style, which both the renderer's CSP and the server's CSP already allow;
there is no inline script.

## Data and compatibility

- No new settings. The splash reads `settings.json` (theme only) synchronously at start-up,
  before the settings service loads; a missing or corrupted file means "System".
- Assets in `build/brand/` (SVG sources, see `build/README.md`); generated icons in
  `build/icon.png`, `build/icon.ico`, `build/icon.icns`.

## Implementation notes

- `build/brand/*.svg`: logo sources with English names (horizontal, vertical, symbol,
  single-colour symbol, monochrome, app icon, favicon; light and dark).
- `scripts/generate-icons.mjs` (run with `npx electron scripts/generate-icons.mjs`): draws
  `build/brand/app-icon-dark.svg` on a canvas with Electron's Chromium at each size and packs
  `icon.ico` (16–256 px, PNG entries) and `icon.icns` (16–1024 px, PNG entries, on Apple's
  824/1024 icon grid); writes `icon.png` (1024 px). electron-builder picks them up from
  `build/` by name.
- `@brand` alias (electron-vite main and renderer, `vite.web.config.ts`, Vitest, tsconfig)
  pointing at `build/brand/`.
- Main process: `src/main/windows/splash-content.ts` (theme choice, page HTML with the
  vertical logo inlined through `?raw`), `src/main/windows/splash.ts` (the window and its
  timing), wired in `src/main/index.ts`; the window icon is set on every window on Windows and
  Linux (`build/icon.png?asset`).
- Renderer: `components/ui/BrandLogo.tsx` (horizontal or vertical logo, theme from the `dark`
  class on `<html>`), used by `TopBar`, `WorkspaceColorPreview` and `AboutSection`; the old
  `LogoIcon` is removed. `src/renderer/public/favicon.svg` combines the light and dark
  favicons with an internal `prefers-color-scheme` style (one file, works wherever SVG
  favicons do). `src/renderer/index.html` carries the loading screen.
- The desktop app sets no native About panel (`app.setAboutPanelOptions`), so the credits are
  only in Settings › About.

## Tests

- Unit (`src/main/windows/splash-content.test.ts`): theme choice from saved settings and the
  OS (missing, corrupted, invalid settings); splash page uses the theme's colours and logo,
  carries the strict CSP and has no script.
- Locale parity test covers the new keys.
- Manual: built app started with a scratch user-data folder in light and dark: splash, top
  bar and About checked on screenshots; `out/web/index.html` rendered without JavaScript to
  check the loading screen in both colour schemes.

## Alternatives considered

- Splash as a second renderer page built by electron-vite: needs a script to pick the theme
  and a multi-page build; a data-URL page generated in main needs neither.
- Favicon as two `<link rel="icon" media="(prefers-color-scheme: …)">` tags: the `media`
  attribute on icons is not honoured by every browser; a single SVG with an internal media
  query is.
- Inline React SVG components for the logo: would duplicate the path data of the SVG sources.

## Changelog

- 2026-12-16 — first version: brand assets, app icons and their generator, favicon, top-bar
  logo, desktop splash, browser loading screen, About logo and credits (@manuxio)
- 2026-12-16 — redesigned About: centred larger logo, version and credits, project links
  and licence, Updates card (desktop), Technical details card with Copy; `app:getInfo`
  reports OS release, architecture and the Electron, Chrome and Node.js versions on the
  desktop (@mongrove-maintainers)
