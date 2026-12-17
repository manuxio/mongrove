---
title: Frameless window with the title bar in the app
slug: frameless-window
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Frameless window with the title bar in the app

## Summary

The desktop app hides the operating system's title bar and window border: the app's own
top bar (logo, toolbar, theme, settings) becomes the title bar, with the OS window buttons
drawn in it, in the colours of the current theme.

## Problem

The native title bar added a second strip above the top bar that only showed the window
title, in the OS colours (a light bar over a dark app, for example), and took vertical space.

## User experience

- **Windows and Linux**: minimize, maximize and close are the OS's own buttons, drawn over
  the right end of the top bar. Their background and symbols follow the top bar: light or
  dark theme, interface text size (bar height) and page zoom. There is no visible
  application menu: everything in it is in the app already (New window in the user menu,
  Settings and About behind the gear, Copy/Paste and zoom by keyboard), and its native-only
  items (Electron's About box, full screen, roles like "Paste and match style") added
  nothing. The menu is still set, hidden, so its keyboard shortcuts keep working.
- **macOS**: the traffic lights stay, vertically centred in the top bar, which leaves room
  for them at its left end. The application menu stays in the macOS menu bar (the system
  always shows one).
- **Moving the window**: drag any empty part of the top bar (the logo included). Double-click
  maximizes or restores, as with a native title bar (on macOS it follows the system's
  "double-click a window's title bar" setting). Snap layouts and the window border resizing
  keep working on Windows.
- Buttons, menus and fields in the top bar stay clickable; menus, popovers and dialogs that
  open over the top bar are clickable too. Dialogs are centred in the space below the top
  bar and never taller than it, so their header never slides under the caption buttons.
- **Server mode** (the app in a browser) is unchanged: the browser draws its own frame; the top
  bar is not a drag area.

## Behaviour details

1. Every app window (they all share the top bar) hides the native title bar. The start-up
   splash was already frameless and is unchanged. There is no other window kind: Settings
   and the other panels are dialogs inside the app window.
2. A new window starts with the overlay in the saved theme's colours (with "system", the OS
   theme) and the bar's height for the saved interface text size, so there is no flash of
   wrong colours before the page loads.
3. The renderer then reports the top bar's computed background, text colour and height
   (inside its bottom border, so the border line runs under the buttons too) on load, on
   every theme, accent or text-size change, when a dialog opens or closes (the colours are
   then the bar's seen through the dialog overlay, so the buttons dim with the window) and on
   every window resize (page zoom); identical values are not sent again.
4. Main accepts only opaque colours written as `#rgb`, `#rrggbb`, `rgb(r, g, b)` or
   `rgba(r, g, b, 1)` and a height of 16-160 CSS pixels; it multiplies the height by the
   page zoom. Requests from anything other than an app window are refused.
5. The top bar keeps its content clear of the caption buttons using the Window Controls
   Overlay CSS variables (`titlebar-area-x`, `titlebar-area-width`); without them it keeps
   138 px free (three 46 px Windows buttons). On macOS it keeps 76 px free on the left.
6. The workspace colour (line, border, tint) is drawn by the app as before; the caption
   buttons use the neutral top bar colour (the tint layer does not reach them).
7. The application menu is still set (`Menu.setApplicationMenu`), rebuilt on a language
   change, so its accelerators (Ctrl+Shift+N, Ctrl+, , zoom, and the developer items in
   development) work; on Windows and Linux it is never shown.
8. The Alt key does not show a menu bar (there is none to show); Alt-based shortcuts of the
   menu are not available, the accelerators (Ctrl+…) are.

## Translations

None.

## Safety

- No data is read or changed.
- The new IPC channel validates its arguments in main (colour strings by a strict
  pattern, numbers by range) and acts only on the window that sent it. In server mode it is
  refused by policy (`denied`) and the web client never calls them.

## Data and compatibility

- No new settings or files. The initial colours come from the saved `theme` and `uiScale`.
- Requires Electron's `titleBarOverlay` (Windows, Linux) and `trafficLightPosition` (macOS).

## Implementation notes

- `src/main/windows/title-bar.ts` (Electron-free): window options per platform, theme colours
  and bar heights, colour parsing, overlay height with the zoom.
- `WindowManager` applies the options to every window, and implements
  `setTitleBarColors` (`win.setTitleBarOverlay`, Windows and Linux).
- IPC: `windows:setTitleBarColors` in `ipc-contract.ts`, preload,
  handlers in `src/main/ipc/windows.ts`; no-ops in `web-api.ts`; `denied` in server mode.
- Renderer: `app/layout/window-chrome.ts` (which chrome the platform needs, colour reporting)
  and `TopBar.tsx` (`data-title-bar`); drag regions and paddings in
  `app/styles.css`. `AppInfo.platform` is kept in the app mode store (desktop only).

## Tests

- Unit: window options per platform, bar heights, colour parsing, overlay height and zoom;
  IPC validation and handlers (sender window only, bad colours and ranges refused); server
  policy (`denied`).
- Renderer: the top bar is a drag area without a menu button on Windows/Linux, leaves room
  for the traffic lights on macOS, and is a plain header in server mode.

## Alternatives considered

- **`frame: false` with buttons drawn by the app**: loses the OS buttons' look, the
  Windows 11 snap layouts flyout and native hover behaviour.
- **A native title bar in the theme's colours**: still a separate strip; Windows and Linux
  do not let an app colour it reliably.

## Changelog

- 2026-12-17 — first version (@manuxio)
- 2026-12-17 — no menu button: the hidden application menu keeps only its shortcuts on
  Windows and Linux; `windows:showAppMenu` removed (@manuxio)
- 2026-12-17 — dialogs stay below the top bar (`--mg-safe-top`): a tall dialog no longer
  slides under the caption buttons (@manuxio)
- 2026-12-17 — the caption buttons dim with the rest of the window while a dialog is open
  (the overlay colour is composited into the reported colours) (@manuxio)
