# Building installers and releasing

Mongrove ships as a desktop app for Windows, macOS and Linux, built with
[electron-builder](https://www.electron.build/) from `electron-builder.yml`.

| System | Installer | File name |
|---|---|---|
| Windows x64 | NSIS setup (per user, installation folder can be changed) | `Mongrove-<version>-setup-x64.exe` |
| macOS Apple silicon | disk image | `Mongrove-<version>-arm64.dmg` |
| macOS Intel | disk image | `Mongrove-<version>-x64.dmg` |
| Linux x64 | AppImage (runs anywhere) | `Mongrove-<version>-x86_64.AppImage` |
| Linux x64 | Debian / Ubuntu package | `mongrove_<version>_amd64.deb` |

The update check of the app (`features/update-check.md`) picks the installer for the user's
system by these names (`src/main/services/updates/asset-choice.ts`): change both together.

## Building locally

```bash
npm ci
npm run dist:win     # on Windows
npm run dist:mac     # on macOS (both architectures)
npm run dist:linux   # on Linux
```

Each script runs `electron-vite build` and then electron-builder; the installers end up in
`release/<version>/` (git-ignored), next to the unpacked app (`win-unpacked/`,
`mac-arm64/`, `linux-unpacked/`) that can be started without installing.

Installers can only be built for the system you are on (native modules such as `kerberos`
and `mongodb-client-encryption` are rebuilt for it); the release workflow builds all three.

Notes:

- `node_modules` must be a real folder. With a `node_modules` that is a link (a symlink or
  a Windows junction to another checkout, e.g. in a `git worktree`), `npm ls` cannot resolve
  the dependency tree and electron-builder packs only the direct dependencies: the app then
  fails at start with missing modules. electron-builder prints
  `cannot find path for dependency` in that case.
- The SmartShell worker (`out/main/shell-worker.js`) and the MCP stdio launcher
  (`out/main/mcp-bridge.js`, run by MCP clients with `ELECTRON_RUN_AS_NODE=1`) run from inside
  `app.asar`; native modules are unpacked to `app.asar.unpacked` automatically.
- To try a packaged build without touching your own data, start it with a scratch profile:
  `release/<version>/win-unpacked/Mongrove.exe --user-data-dir=<empty folder>`.

## Code signing

No signing certificate is configured yet. What users see:

- **Windows**: the setup and the app are unsigned. Microsoft Defender SmartScreen may show
  "Windows protected your PC" on the first start of the setup: click **More info**, then
  **Run anyway**. Managed machines may block unsigned software altogether; administrators
  can allow it by hash or path.
- **macOS**: the app is *ad-hoc signed* (`identity: '-'` in `electron-builder.yml`), which
  Apple silicon requires to run it at all, but it is not signed with a Developer ID nor
  notarized. Gatekeeper refuses the first start ("Apple could not verify…"): open
  **System Settings › Privacy & Security** and click **Open Anyway** (or Control-click the
  app in Finder and choose **Open**). If macOS says the app "is damaged", the download was
  quarantined: run `xattr -dr com.apple.quarantine /Applications/Mongrove.app`.
- **Linux**: packages are not signed. Make the AppImage executable
  (`chmod +x Mongrove-*.AppImage`) and run it; install the deb with
  `sudo apt install ./mongrove_<version>_amd64.deb`.

When certificates become available: for Windows set `CSC_LINK` / `CSC_KEY_PASSWORD` (or an
Azure Trusted Signing configuration) as repository secrets and pass them to the Windows
build; for macOS remove `identity: '-'`, set `hardenedRuntime: true`, provide the Developer ID
certificate (`CSC_LINK`, `CSC_KEY_PASSWORD`) and the notarization credentials
(`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`) to the macOS build.

## Releasing a version

Releases are built by `.github/workflows/release.yml` and published as a **draft** GitHub
Release, so a maintainer reviews them before anyone can download them. The update check of
the app only sees published (non-draft, non-pre-release) releases.

1. **Bump the version** in `package.json` (and `package-lock.json`) on a branch, following
   [semantic versioning](https://semver.org): `npm version 0.4.0 --no-git-tag-version`.
   If `CHANGELOG.md` exists, add a `## [0.4.0] - <date>` section with the changes. Open a
   pull request (`chore(release): 0.4.0`) and merge it when CI is green.
2. **Tag** the merge commit on `main` and **push the tag**:

   ```bash
   git switch main && git pull
   git tag -a v0.4.0 -m "Mongrove 0.4.0"
   git push origin v0.4.0
   ```

   The tag must be `v` + the version in `package.json`, or the workflow stops.
3. **Wait for the workflow**: it runs typecheck, lint and tests once, builds the installers on
   Windows, macOS and Linux, and creates the draft release `Mongrove v0.4.0` with every
   installer attached, plus the SBOM (`mongrove-<version>.cdx.json` in CycloneDX and
   `mongrove-<version>.spdx.json` in SPDX: the production dependencies, from
   `package-lock.json`) and the signed build provenance of all of them
   (`mongrove-<version>.sigstore.json`, see below). The release notes are the `CHANGELOG.md` section of the version or,
   without one, notes generated by GitHub from the merged pull requests. A tag with a
   pre-release suffix (`v0.5.0-beta.1`) creates a draft marked as pre-release.
   The same tag also starts the `image` workflow, which publishes the server image as
   `ghcr.io/manuxio/mongrove:<version>` (plus `X.Y` and, for a final release, `latest`)
   right away: unlike the draft, it does not wait for the release to be published. Once the
   image is out, the same workflow publishes the Helm chart
   `oci://ghcr.io/manuxio/charts/mongrove` at the same version (`features/helm-chart.md`).
4. **Review the draft** on GitHub (Releases): edit the notes, download and try at least one
   installer.
5. **Publish** the release. From then on the update check of every installed Mongrove (with
   automatic checks on) offers it within a day.

If the build fails, fix it on `main`, delete the draft release and the tag
(`git push --delete origin v0.4.0 && git tag -d v0.4.0`), and tag again.

**Dry run**: start the `release` workflow by hand (Actions › release › Run workflow) on any
branch. It runs the checks and builds the installers, keeps them as workflow artifacts for 14
days, and creates no release.

## Supply chain

- **SBOM**: every release carries the SBOM of the production dependencies (see above). Between
  releases, GitHub's dependency graph exports one for `main` (Insights › Dependency graph ›
  Export SBOM).
- **OpenSSF Scorecard**: `.github/workflows/scorecard.yml` rates the repository's practices on
  every push to `main` and weekly; the findings are in the code scanning dashboard and the
  score in the README badge.
- **Build provenance**: the release job signs an SLSA provenance attestation for every
  installer and SBOM (`actions/attest-build-provenance`, keyless, through GitHub's Sigstore
  instance). It records the commit, the workflow and the run that built each file. GitHub
  keeps it (Actions › Attestations) and the release carries it as
  `mongrove-<version>.sigstore.json`.
- **Fuzzing**: property-based tests with fast-check (`tests/fuzz/`, `*.property.test.ts`)
  feed thousands of generated inputs to the parsers of untrusted text on every `npm test`.
- **Known advisories**: `osv-scanner.toml` lists the advisories that do not affect Mongrove,
  each with the reason and a date to look at it again; Scorecard and `osv-scanner` skip
  them. Remove an entry as soon as the fixed version can be installed.
- **Reporting a vulnerability**: see [SECURITY.md](../SECURITY.md).

### Verifying a release

With the [GitHub CLI](https://cli.github.com/), from the folder of the downloaded file:

```bash
gh attestation verify Mongrove-0.4.0-setup-x64.exe --repo manuxio/mongrove
```

Offline, with the bundle attached to the release:

```bash
gh attestation verify Mongrove-0.4.0-setup-x64.exe --repo manuxio/mongrove \
  --bundle mongrove-0.4.0.sigstore.json
```

The command checks the file's digest against the signed provenance and prints the workflow
and commit that built it; it fails if the file was changed or built anywhere else.
