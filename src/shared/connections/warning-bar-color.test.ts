import { describe, expect, it } from 'vitest'
import { CONNECTION_COLORS, type Environment } from '../types/connection'
import { contrastRatio } from './color'
import {
  ENVIRONMENT_BAR_COLORS,
  isWarningBarColor,
  warningBarBackground,
  warningBarColors
} from './warning-bar-color'

const ENVIRONMENTS: Environment[] = ['production', 'test', 'development', 'none']

describe('warning bar colour', () => {
  it('follows the environment by default', () => {
    for (const environment of ENVIRONMENTS) {
      expect(
        warningBarBackground({ environment, color: '#2e64c4', warningBarColor: 'environment' })
      ).toBe(ENVIRONMENT_BAR_COLORS[environment])
    }
    expect(ENVIRONMENT_BAR_COLORS.production).toBe('#c0392b')
  })

  it('uses the connection colour, or the environment one when there is none', () => {
    const base = { environment: 'production' as const, warningBarColor: 'connection' }
    expect(warningBarBackground({ ...base, color: '#8e44ad' })).toBe('#8e44ad')
    expect(warningBarBackground({ ...base, color: null })).toBe('#c0392b')
  })

  it('uses a palette colour as it is and ignores unknown values', () => {
    expect(
      warningBarBackground({ environment: 'test', color: null, warningBarColor: '#8e44ad' })
    ).toBe('#8e44ad')
    expect(
      warningBarBackground({ environment: 'test', color: null, warningBarColor: '#123456' })
    ).toBe(ENVIRONMENT_BAR_COLORS.test)
  })

  it('accepts only the modes and the palette colours', () => {
    for (const value of ['environment', 'connection', ...CONNECTION_COLORS]) {
      expect(isWarningBarColor(value)).toBe(true)
    }
    for (const value of ['red', '#123456', null, undefined, 3]) {
      expect(isWarningBarColor(value)).toBe(false)
    }
  })

  // The bar is a solid colour drawn the same way in the light and the dark theme.
  it.each([...CONNECTION_COLORS, ...Object.values(ENVIRONMENT_BAR_COLORS)])(
    'keeps the text on %s at >= 4.5:1 in both themes',
    (color) => {
      const { background, foreground } = warningBarColors({
        environment: 'none',
        color: null,
        warningBarColor: color
      })
      expect(background).toBe(color)
      expect(contrastRatio(background, foreground)).toBeGreaterThanOrEqual(4.5)
    }
  )
})
