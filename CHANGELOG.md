# Changelog

The changes users notice in each version of Mongrove. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the versions follow
[semantic versioning](https://semver.org). The desktop app, the server image and the Helm
chart share the version number.

## [0.2.0] - 2026-12-23

### Added

- **Large results load in groups.** The documents of a page appear while they arrive, in the
  query and aggregation tabs, and *Stop* also interrupts the download.
- **Question before downloading more.** When a page exceeds 16 MB, loading stops and Mongrove
  asks "Download more data (max 16 MB)?". The size can be changed in *Settings › Queries and
  results* (16 to 256 MB). See `features/progressive-results.md`.
- **Compressed connection (server mode).** Messages between the browser and the server are
  compressed: typical results use about a quarter of the traffic. Nothing to configure.

### Changed

- "The request is not valid" shows the reason under it.
- Server mode: other large responses, such as chart data, may reach 64 MiB (it was 16 MiB).
  Beyond that a message says that the result is too large.

### Fixed

- Server mode: queries that worked with a low limit failed with a higher one when the page
  exceeded 16 MiB, without saying why.
- After a failed change of the page size, the previous size could not be chosen again.
- A slow connection could be closed while a large result was being sent.

### Upgrading

No configuration changes. From 0.1.1 or earlier with Helm, read the notes of 0.1.2 first.

## [0.1.2] - 2026-12-23

### Added

- Helm chart: the encryption key (`MONGROVE_SECRET_KEY`) is generated once, in its own Secret
  `<release>-key`, and never changes again, with Argo CD too. Other secrets can be added or
  changed with `secret.create: true`.
- Server mode: a changed encryption key is reported in the log at start and in
  Administration, with the connections whose passwords must be entered again.

### Upgrading

The first upgrade copies the current key into `<release>-key`. Keep a backup of it: without
it the stored passwords cannot be read. See `deploy/README.md`.

## [0.1.1] - 2026-12-23

### Fixed

- Server mode: SmartShell did not start in the published image (`ERR_ACCESS_DENIED`).
- When a shell cannot start, the reason is shown in the tab and written to the server log.

### Changed

- Kubernetes: only the last two old ReplicaSets are kept after a deploy.

## [0.1.0] - 2026-12-21

First version: desktop app for Windows, macOS and Linux, server image and Helm chart.

[0.2.0]: https://github.com/manuxio/mongrove/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/manuxio/mongrove/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/manuxio/mongrove/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/manuxio/mongrove/releases/tag/v0.1.0
