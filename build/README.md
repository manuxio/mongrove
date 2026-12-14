# build/

Installer resources used by electron-builder (`buildResources` in `electron-builder.yml`).
This folder is not packaged into the app.

The app icon is not here yet: adding it is a Phase 6 item in `ROADMAP.md`. Until then
electron-builder uses its default Electron icon. When it is added, the expected files are:

- `icon.ico` (Windows, 256x256)
- `icon.icns` (macOS)
- `icon.png` (Linux, 512x512 or larger)
