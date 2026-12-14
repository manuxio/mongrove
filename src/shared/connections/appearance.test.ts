import { describe, expect, it } from 'vitest'
import { emptySecretFlags, type AppearanceConfig } from '../types/connection'
import { normalizeAppearance, normalizeSavedConnection } from './appearance'
import { newConnectionConfig } from './defaults'

const config = newConnectionConfig('a', new Date('2026-01-01T00:00:00Z'))
const current = config.appearance

/** An appearance as an older main process or file would send it. */
function legacy(extra: Record<string, unknown>): AppearanceConfig {
  const { workspaceColor: _w, warningBarColor: _b, ...rest } = current
  return { ...rest, ...extra } as unknown as AppearanceConfig
}

describe('normalizeAppearance', () => {
  it('returns a complete appearance unchanged (same object)', () => {
    expect(normalizeAppearance(current)).toBe(current)
  })

  it('migrates tintWorkspace and defaults the warning bar colour', () => {
    expect(normalizeAppearance(legacy({ tintWorkspace: true }))).toEqual({
      ...current,
      workspaceColor: { style: 'tint', strength: 12 },
      warningBarColor: 'environment'
    })
    const plain = normalizeAppearance(legacy({}))
    expect(plain).toEqual(current)
    expect(plain).not.toHaveProperty('tintWorkspace')
  })

  it('replaces invalid values', () => {
    const broken = {
      ...current,
      workspaceColor: { style: 'glow', strength: 99 },
      warningBarColor: '#123456'
    } as unknown as AppearanceConfig
    expect(normalizeAppearance(broken)).toEqual(current)
  })

  it('normalises a saved connection only when needed', () => {
    const ok = { config, secrets: emptySecretFlags() }
    expect(normalizeSavedConnection(ok)).toBe(ok)
    const old = { config: { ...config, appearance: legacy({}) }, secrets: emptySecretFlags() }
    expect(normalizeSavedConnection(old).config.appearance).toEqual(current)
  })
})
