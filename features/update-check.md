---
title: Update check
slug: update-check
status: accepted
area: settings
authors: ["@mongrove-maintainers"]
created: 2026-12-15
since:
issue:
pr:
superseded_by:
---

# Update check

## Summary

Mongrove tells the user when a newer version is available and makes downloading it easy.
It never downloads or installs updates by itself.

## Problem

Automatic updates are a problem in companies: Windows machines managed with restrictive
Group Policies often block or forbid software that updates itself, and administrators want to
decide when a new version is rolled out. Users still need to know that a new version exists.

## User experience

- At startup (at most once a day) and with **Check for updates** in Settings › About,
  Mongrove asks GitHub Releases for the latest version.
- When a newer version exists, a discreet notice appears in the status bar ("Mongrove 0.4.0
  is available") with **What's new** (release notes) and **Download**.
- **Download** opens the release page, or directly the installer that matches the user's
  system and architecture (e.g. the Windows x64 setup, the macOS arm64 dmg, the Linux
  AppImage or deb), in the default browser. Mongrove does not run it.
- **Skip this version** hides the notice until a newer one comes out.
- Settings: *Check for updates automatically* (on by default) can be turned off; when off,
  Mongrove never contacts the network for updates unless the user clicks the button.
- States: checking, up to date, new version available, check failed (offline, proxy) with a
  short message; a failure is never shown as an error dialog.

## Behaviour details

- Only stable releases are offered; pre-releases only if the user opts in (later).
- The check sends no personal data: a plain HTTPS request to the public GitHub API, with a
  generic user agent (`Mongrove/<version>`).
- Version comparison uses semantic versioning.
- The system proxy is used (Electron `net` module), so corporate proxies work.

## Translations

Notice texts, buttons and Settings labels in every language. Release notes are shown as
published (not translated).

## Safety

- Nothing is downloaded or executed by Mongrove; the user downloads the installer with the
  browser and installs it as usual (or the administrator deploys it).
- Network access for updates can be disabled entirely.

## Data and compatibility

- New settings: automatic check on/off, skipped version, time of the last check.
- Administrators may want to disable the check for all users: a machine-wide policy (for
  example a registry value on Windows or a file next to the executable) is an open question.

## Implementation notes

Main process: a small `UpdateService` using `net.fetch` on
`https://api.github.com/repos/<owner>/<repo>/releases/latest`; IPC to the renderer for the
status bar notice and the Settings button. No `electron-updater`.

## Tests

Unit: version comparison, choosing the asset for platform/architecture, skip-version rule,
once-a-day throttling, offline handling (mocked fetch).

## Alternatives considered

- **electron-updater with automatic install**: convenient for home users, but conflicts with
  managed corporate environments (GPO, software whitelisting, per-machine installs). Rejected.

## Open questions

- A machine-wide setting to disable the check (registry / config file), for administrators.

## Changelog

- 2026-12-15 — first version: notify and help download, no automatic install (@mongrove-maintainers)
