# build/

Installer resources used by electron-builder (`buildResources` in `electron-builder.yml`).
This folder is not packaged into the app.

## App icon

electron-builder picks these up by name:

- `icon.ico` — Windows (16, 24, 32, 48, 64, 128 and 256 px, PNG-compressed entries)
- `icon.icns` — macOS (16 to 1024 px; the rounded square sits on Apple's icon grid, 824 of
  1024 px, centred)
- `icon.png` — Linux and fallback (1024x1024, full bleed). The desktop app also uses it as
  the window icon on Windows and Linux.

They are generated from `brand/app-icon-dark.svg` (the dark variant reads well on both light
and dark taskbars and docks). After changing the SVG, regenerate them and commit the result:

```bash
npx electron scripts/generate-icons.mjs
```

The script uses Electron's Chromium to draw the SVG on a canvas at each size, then packs the
PNGs into the `.ico` and `.icns` containers; it needs no other tool.

## Brand assets (`brand/`)

The logo sources, as SVG with outlined shapes (the wordmark is paths, not text, so no font
is needed). `-light` files are for light backgrounds, `-dark` files for dark backgrounds.

| File | Use |
|---|---|
| `logo-horizontal-{light,dark}.svg` | Symbol + MONGROVE wordmark side by side (app top bar) |
| `logo-vertical-{light,dark}.svg` | Symbol above the wordmark (desktop splash, About) |
| `symbol-{light,dark}.svg` | Symbol only |
| `symbol-green-{light,dark}.svg` | Symbol only, single colour (green) |
| `logo-mono-{white,black}.svg` | Horizontal logo, single colour |
| `app-icon-{light,dark}.svg` | App icon (rounded square); source of the files above |
| `favicon-{light,dark}.svg` | Favicon; combined into `src/renderer/public/favicon.svg` |

Palette: light theme green `#1A7350`, text `#1B1F23`, background `#EEF4F0`; dark theme
green `#34C38F`, text `#E6ECEA`, background `#151B1E`.

The renderer imports the logos through the `@brand` alias (see `electron.vite.config.ts` and
`vite.web.config.ts`), and the main process inlines `logo-vertical-*.svg` in the splash
window.
