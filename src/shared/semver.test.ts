import { describe, expect, it } from 'vitest'
import { compareSemver, isNewerVersion, normalizeVersion, parseSemver } from './semver'

describe('parseSemver', () => {
  it('reads plain, v-prefixed, pre-release and build versions', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] })
    expect(parseSemver('v0.4.0')).toEqual({ major: 0, minor: 4, patch: 0, prerelease: [] })
    expect(parseSemver('1.0.0-beta.2+build.7')).toEqual({
      major: 1,
      minor: 0,
      patch: 0,
      prerelease: ['beta', '2']
    })
  })

  it.each(['', '1', '1.2', '1.2.3.4', '01.2.3', '1.2.3-', '1.2.3-01', 'latest', 'v', '1.2.x'])(
    'rejects %j',
    (text) => {
      expect(parseSemver(text)).toBeNull()
    }
  )
})

describe('compareSemver / isNewerVersion', () => {
  const cmp = (a: string, b: string): number => compareSemver(parseSemver(a)!, parseSemver(b)!)

  it('compares major, minor and patch numerically', () => {
    expect(cmp('1.10.0', '1.9.0')).toBe(1)
    expect(cmp('0.0.2', '0.0.10')).toBe(-1)
    expect(cmp('2.0.0', '10.0.0')).toBe(-1)
    expect(cmp('1.2.3', 'v1.2.3')).toBe(0)
  })

  it('follows the semver.org pre-release precedence', () => {
    const ordered = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0'
    ]
    for (let i = 1; i < ordered.length; i++) {
      expect(cmp(ordered[i]!, ordered[i - 1]!), `${ordered[i]} > ${ordered[i - 1]}`).toBe(1)
      expect(cmp(ordered[i - 1]!, ordered[i]!)).toBe(-1)
    }
  })

  it('ignores build metadata', () => {
    expect(cmp('1.0.0+a', '1.0.0+b')).toBe(0)
  })

  it('isNewerVersion is false for equal, older or invalid versions', () => {
    expect(isNewerVersion('v0.4.0', '0.3.9')).toBe(true)
    expect(isNewerVersion('0.4.0', '0.4.0-rc.1')).toBe(true)
    expect(isNewerVersion('0.4.0', '0.4.0')).toBe(false)
    expect(isNewerVersion('0.3.0', '0.4.0')).toBe(false)
    expect(isNewerVersion('nightly', '0.4.0')).toBe(false)
  })

  it('normalizeVersion drops the v and build metadata', () => {
    expect(normalizeVersion('v1.2.3+abc')).toBe('1.2.3')
    expect(normalizeVersion('1.2.3-rc.1')).toBe('1.2.3-rc.1')
    expect(normalizeVersion('x')).toBeNull()
  })
})
