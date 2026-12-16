import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chooseAsset, installerNames, type ReleaseAsset } from './asset-choice'

const V = '0.4.0'
const BASE = 'https://github.com/manuxio/mongrove/releases/download/v0.4.0/'

/** Every artifact a release built from electron-builder.yml carries. */
const RELEASE_ASSETS: ReleaseAsset[] = [
  'Mongrove-0.4.0-setup-x64.exe',
  'Mongrove-0.4.0-setup-x64.exe.blockmap',
  'Mongrove-0.4.0-x64.dmg',
  'Mongrove-0.4.0-arm64.dmg',
  'Mongrove-0.4.0-x86_64.AppImage',
  'mongrove_0.4.0_amd64.deb',
  'latest.yml'
].map((name) => ({ name, url: BASE + name }))

const pick = (platform: string, arch: string, linuxPackage?: 'appimage' | 'deb'): string | null =>
  chooseAsset(RELEASE_ASSETS, V, { platform, arch, linuxPackage })?.name ?? null

describe('chooseAsset', () => {
  it('Windows: the NSIS setup of the architecture (Arm runs the x64 build)', () => {
    expect(pick('win32', 'x64')).toBe('Mongrove-0.4.0-setup-x64.exe')
    expect(pick('win32', 'arm64')).toBe('Mongrove-0.4.0-setup-x64.exe')
  })

  it('macOS: the dmg of the architecture; Apple silicon falls back to Intel', () => {
    expect(pick('darwin', 'arm64')).toBe('Mongrove-0.4.0-arm64.dmg')
    expect(pick('darwin', 'x64')).toBe('Mongrove-0.4.0-x64.dmg')
    const intelOnly = RELEASE_ASSETS.filter((a) => a.name !== 'Mongrove-0.4.0-arm64.dmg')
    expect(chooseAsset(intelOnly, V, { platform: 'darwin', arch: 'arm64' })?.name).toBe(
      'Mongrove-0.4.0-x64.dmg'
    )
    const armOnly = RELEASE_ASSETS.filter((a) => a.name !== 'Mongrove-0.4.0-x64.dmg')
    expect(chooseAsset(armOnly, V, { platform: 'darwin', arch: 'x64' })).toBeNull()
  })

  it('Linux: the same package format as the running copy, with electron-builder arch names', () => {
    expect(pick('linux', 'x64', 'appimage')).toBe('Mongrove-0.4.0-x86_64.AppImage')
    expect(pick('linux', 'x64', 'deb')).toBe('mongrove_0.4.0_amd64.deb')
    expect(pick('linux', 'x64')).toBe('Mongrove-0.4.0-x86_64.AppImage')
    // No arm64 builds are published: the release page is used.
    expect(pick('linux', 'arm64', 'deb')).toBeNull()
  })

  it('returns null on unknown systems or when the asset is missing', () => {
    expect(pick('freebsd', 'x64')).toBeNull()
    expect(chooseAsset([], V, { platform: 'win32', arch: 'x64' })).toBeNull()
  })

  it('keeps the URL of the chosen asset', () => {
    expect(chooseAsset(RELEASE_ASSETS, V, { platform: 'win32', arch: 'x64' })?.url).toBe(
      BASE + 'Mongrove-0.4.0-setup-x64.exe'
    )
  })
})

describe('installerNames and electron-builder.yml', () => {
  // The names must follow the artifactName patterns of the build configuration.
  const config = readFileSync(
    resolve(import.meta.dirname, '../../../../electron-builder.yml'),
    'utf8'
  )

  it('uses the configured artifact name patterns', () => {
    expect(config).toContain('artifactName: ${productName}-${version}-setup-${arch}.${ext}')
    expect(config).toContain('artifactName: ${productName}-${version}-${arch}.${ext}')
    expect(config).toContain('artifactName: ${name}_${version}_${arch}.${ext}')
    expect(config).toMatch(/^productName: Mongrove$/m)
    expect(installerNames(V, { platform: 'win32', arch: 'x64' })[0]).toBe(
      'Mongrove-0.4.0-setup-x64.exe'
    )
  })
})
