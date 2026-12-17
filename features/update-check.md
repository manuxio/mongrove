---
title: Update check
slug: update-check
status: implemented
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

### Administrators

An administrator can turn the update check off for every user of a machine. Any one of
these disables it:

| Source | Value |
|---|---|
| Environment variable | `MONGROVE_DISABLE_UPDATE_CHECK` = `1` (also `true`, `yes`, `on`) |
| Windows policy registry value | `HKLM\Software\Policies\Mongrove`, `DisableUpdateCheck` (DWORD), non-zero (e.g. deployed by Group Policy Preferences) |
| `policy.json` in the system configuration folder | `{ "disableUpdateCheck": true }` in `%ProgramData%\Mongrove\` (Windows), `/Library/Application Support/Mongrove/` (macOS), `/etc/mongrove/` (Linux) |

- When disabled, Mongrove never contacts GitHub: no automatic check and no manual check.
- Settings › About shows the status "Disabled by your administrator: Mongrove does not check
  for updates on this computer", the **Check for updates** button disabled, and *Check for
  updates automatically* switched off and locked with the hint "Disabled by your
  administrator". The user's own setting is kept and applies again if the policy is removed.
- The sources are read once at startup (a change needs a restart). A source that cannot be
  read (no permission, invalid JSON, `reg.exe` failing) counts as "not set".

## Behaviour details

- Only stable releases are offered; pre-releases only if the user opts in (later).
- The check sends no personal data: a plain HTTPS request to the public GitHub API, with a
  generic user agent (`Mongrove/<version>`).
- Version comparison uses semantic versioning.
- The system proxy is used (Electron `net` module), so corporate proxies work.
- Desktop app only. In server mode the update channels are denied by the channel policy and
  Settings › About shows no update controls: the server is updated by its administrator.
- "At most once a day": every completed attempt (success or failure) counts, so a machine
  behind a blocking proxy makes one request a day, not one per start. A running app looks
  every hour whether a day has passed. The first automatic check runs 10 seconds after the
  start, so it never slows the startup. Development builds (`npm run dev`) never check
  automatically; the button works there too.
- No published release yet (GitHub answers 404): "up to date". Drafts and pre-releases are
  never offered.
- A failed check keeps the release found by an earlier check in the same session, so the
  notice does not disappear when the network drops.
- Release links are accepted only when they are `https://github.com/manuxio/mongrove/releases/…`
  URLs; they open in the default browser (the window's link handler only opens https URLs).
- **What's new** shows the release title, date and notes as plain text (Markdown source as
  published) in a dialog, with **Open release page** and **Download**.
- The installer is chosen by file name, following the `artifactName` patterns of
  `electron-builder.yml`: Windows `Mongrove-<v>-setup-x64.exe` (also for Windows on Arm,
  which emulates x64); macOS `Mongrove-<v>-<arm64|x64>.dmg` (Apple silicon falls back to the
  Intel build); Linux the same format as the running copy (an AppImage when the `APPIMAGE`
  variable is set, otherwise the deb), `Mongrove-<v>-x86_64.AppImage` or
  `mongrove_<v>_amd64.deb`. Without a match, Download opens the release page.

## Translations

Notice texts, buttons and Settings labels in every language. Release notes are shown as
published (not translated).

## Safety

- Nothing is downloaded or executed by Mongrove; the user downloads the installer with the
  browser and installs it as usual (or the administrator deploys it).
- Network access for updates can be disabled entirely, by the user or machine-wide by an
  administrator.
- The registry is read with the system's `reg.exe` by absolute path
  (`%SystemRoot%\System32\reg.exe`, with a 5-second timeout), never a `reg` found in `PATH`.

## Data and compatibility

- New settings: automatic check on/off, skipped version, time of the last check — the
  `updates` group of `settings.json` (`checkAutomatically`, default `true`;
  `skippedVersion`, a semantic version or `null`; `lastCheckAt`, epoch milliseconds or
  `null`). Files written by older versions load with the defaults.
- Machine-wide policy (read only, never written by Mongrove): see "Administrators".

## Implementation notes

Main process: a small `UpdateService` using `net.fetch` on
`https://api.github.com/repos/<owner>/<repo>/releases/latest`; IPC to the renderer for the
status bar notice and the Settings button. No `electron-updater`.

As built:

- `src/shared/semver.ts`: parse and compare (semver.org precedence, pre-releases included).
- `src/main/services/updates/update-service.ts`: `UpdateService` (Electron-free, fetch and
  settings injected): `status()`, `check()` (concurrent calls share one request),
  `checkIfDue()`, `skip(version)`, `start()` / `stop()` for the hourly timer.
  `asset-choice.ts`: the installer per platform and architecture.
- `src/main/services/updates/update-policy.ts`: `readUpdatePolicy` (environment, registry,
  `policy.json`; sources injected for tests). `UpdateService` takes the result as
  `disabledByPolicy` (a promise: checks wait for it) and reports it in
  `UpdateStatus.disabledByPolicy`.
- `src/main/ipc/updates.ts`: `updates:status`, `updates:check`, `updates:skip`; the
  `updates:changed` event goes to every window. Wired in `src/main/ipc/index.ts` with
  `net.fetch`.
- `src/shared/types/updates.ts`: `UpdateStatus` (`idle | checking | upToDate | available |
  failed`, the release, `skipped`, `failure: network | response`).
- Renderer `features/updates/`: `UpdateNotice` (status bar menu), `ReleaseNotesDialog`,
  `UpdateCheckPanel` (Settings › About: button, state, last check, automatic switch).
- Server mode: the channels are `denied` in `CHANNEL_POLICY` and registered as desktop-only
  handlers that refuse.

## Tests

Unit: version comparison, choosing the asset for platform/architecture, skip-version rule,
once-a-day throttling, offline handling (mocked fetch).

As built: `src/shared/semver.test.ts`, `src/main/services/updates/asset-choice.test.ts`
(also checks the artifact name patterns in `electron-builder.yml`),
`src/main/services/updates/update-policy.test.ts` (each source, `reg query` output,
`policy.json` parsing, folders), `src/main/services/updates/update-service.test.ts`
(administrator policy, request headers, 404, drafts and
pre-releases, offline and unexpected answers, skip rule, throttling and timer, URL checks),
`src/main/services/settings/settings-updates.test.ts` (the `updates` settings group) and
the channel policy test (`src/server/policy/channel-policy.test.ts`). Manual: packaged
Windows build started with a scratch profile; About and status bar notice checked on
screenshots.

## Alternatives considered

- **electron-updater with automatic install**: convenient for home users, but conflicts with
  managed corporate environments (GPO, software whitelisting, per-machine installs). Rejected.

## Changelog

- 2026-12-15 — first version: notify and help download, no automatic install (@mongrove-maintainers)
- 2026-12-16 — implemented: `UpdateService` with `net.fetch`, once-a-day automatic check,
  status bar notice (What's new, Download, Skip this version), Settings › About button and
  automatic switch, `updates` settings group, denied in server mode. The machine-wide
  administrator policy stays an open question (@mongrove-maintainers)
- 2026-12-17 — machine-wide switch for administrators: `MONGROVE_DISABLE_UPDATE_CHECK`,
  the Windows policy value `HKLM\Software\Policies\Mongrove\DisableUpdateCheck` and
  `policy.json`; Settings shows the switch locked (@manuxio)
