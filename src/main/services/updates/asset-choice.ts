/**
 * Which release asset is "the installer for this system" (features/update-check.md). The
 * names follow the `artifactName` patterns of electron-builder.yml:
 *
 * - Windows (NSIS):  Mongrove-<version>-setup-<arch>.exe   (arch: x64)
 * - macOS (dmg):     Mongrove-<version>-<arch>.dmg         (arch: x64, arm64)
 * - Linux AppImage:  Mongrove-<version>-<arch>.AppImage    (arch: x86_64, arm64)
 * - Linux deb:       mongrove_<version>_<arch>.deb         (arch: amd64, arm64)
 *
 * electron-builder renames the architecture for AppImage and deb (builder-util
 * `getArtifactArchName`). Keep this file in step with electron-builder.yml.
 */

export interface ReleaseAsset {
  name: string
  url: string
}

/** The Linux package this copy came from: an AppImage sets `APPIMAGE`, otherwise deb. */
export type LinuxPackage = 'appimage' | 'deb'

export interface SystemInfo {
  /** `process.platform`. */
  platform: string
  /** `process.arch`. */
  arch: string
  linuxPackage?: LinuxPackage | undefined
}

const PRODUCT = 'Mongrove'
const PACKAGE = 'mongrove'

const APPIMAGE_ARCH: Record<string, string> = { x64: 'x86_64', arm64: 'arm64' }
const DEB_ARCH: Record<string, string> = { x64: 'amd64', arm64: 'arm64' }

/** Candidate file names, best first. */
export function installerNames(version: string, system: SystemInfo): string[] {
  const { platform, arch } = system
  switch (platform) {
    case 'win32':
      // Windows on Arm runs the x64 build under emulation.
      return unique([
        `${PRODUCT}-${version}-setup-${arch}.exe`,
        `${PRODUCT}-${version}-setup-x64.exe`
      ])
    case 'darwin':
      // Apple silicon runs the Intel build with Rosetta; not the other way round.
      return unique(
        arch === 'arm64'
          ? [`${PRODUCT}-${version}-arm64.dmg`, `${PRODUCT}-${version}-x64.dmg`]
          : [`${PRODUCT}-${version}-${arch}.dmg`]
      )
    case 'linux': {
      const appImage = APPIMAGE_ARCH[arch]
      const deb = DEB_ARCH[arch]
      const appImageName = appImage ? `${PRODUCT}-${version}-${appImage}.AppImage` : null
      const debName = deb ? `${PACKAGE}_${version}_${deb}.deb` : null
      const order =
        system.linuxPackage === 'deb' ? [debName, appImageName] : [appImageName, debName]
      return order.filter((name): name is string => name !== null)
    }
    default:
      return []
  }
}

/** The installer for this system among the release assets, or null (use the release page). */
export function chooseAsset(
  assets: readonly ReleaseAsset[],
  version: string,
  system: SystemInfo
): ReleaseAsset | null {
  for (const name of installerNames(version, system)) {
    const asset = assets.find((candidate) => candidate.name === name)
    if (asset) return asset
  }
  return null
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}
