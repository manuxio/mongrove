import { describe, expect, it } from 'vitest'
import { compositeColor, parseRgba } from './window-chrome'

describe('parseRgba', () => {
  it('reads both rgb() syntaxes, with and without alpha', () => {
    expect(parseRgba('rgb(250, 251, 251)')).toEqual([250, 251, 251, 1])
    expect(parseRgba('rgba(15, 20, 25, 0.45)')).toEqual([15, 20, 25, 0.45])
    expect(parseRgba('rgb(0 0 0 / 0.55)')).toEqual([0, 0, 0, 0.55])
  })

  it('refuses anything else', () => {
    expect(parseRgba('#ffffff')).toBeNull()
    expect(parseRgba('transparent')).toBeNull()
    expect(parseRgba('rgb(a, b, c)')).toBeNull()
  })
})

describe('compositeColor', () => {
  it('returns the base colour, opaque, without layers', () => {
    expect(compositeColor('rgb(250, 251, 251)', [])).toBe('rgb(250, 251, 251)')
  })

  it('dims the base like a dialog overlay does', () => {
    expect(compositeColor('rgb(255, 255, 255)', ['rgba(0, 0, 0, 0.5)'])).toBe('rgb(128, 128, 128)')
  })

  it('applies stacked overlays in order and skips unreadable ones', () => {
    expect(
      compositeColor('rgb(200, 200, 200)', ['rgba(0, 0, 0, 0.5)', 'oops', 'rgba(0, 0, 0, 0.5)'])
    ).toBe('rgb(50, 50, 50)')
  })

  it('leaves an unreadable base untouched', () => {
    expect(compositeColor('#fff', ['rgba(0, 0, 0, 0.5)'])).toBe('#fff')
  })
})
