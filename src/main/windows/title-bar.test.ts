import { describe, expect, it } from 'vitest'
import {
  MAX_TITLE_BAR_HEIGHT,
  MIN_TITLE_BAR_HEIGHT,
  TITLE_BAR_COLORS,
  TITLE_BAR_HEIGHT,
  TRAFFIC_LIGHT_POSITION,
  parseTitleBarColor,
  titleBarOverlay,
  titleBarWindowOptions,
  usesTitleBarOverlay
} from './title-bar'

describe('titleBarWindowOptions', () => {
  it('draws the caption buttons over the TopBar on Windows and Linux', () => {
    for (const platform of ['win32', 'linux']) {
      expect(usesTitleBarOverlay(platform)).toBe(true)
      expect(titleBarWindowOptions(platform, 'dark', 'default')).toEqual({
        titleBarStyle: 'hidden',
        titleBarOverlay: { ...TITLE_BAR_COLORS.dark, height: 47 }
      })
    }
    expect(titleBarWindowOptions('win32', 'light', 'large')).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...TITLE_BAR_COLORS.light, height: TITLE_BAR_HEIGHT.large }
    })
  })

  it('keeps the traffic lights on macOS, centred in the TopBar', () => {
    expect(usesTitleBarOverlay('darwin')).toBe(false)
    expect(titleBarWindowOptions('darwin', 'light', 'default')).toEqual({
      titleBarStyle: 'hidden',
      trafficLightPosition: TRAFFIC_LIGHT_POSITION
    })
  })

  it('keeps the native frame elsewhere', () => {
    expect(titleBarWindowOptions('freebsd', 'light', 'default')).toEqual({})
  })

  it('follows the TopBar height for each interface text size (3 rem minus the border)', () => {
    expect(TITLE_BAR_HEIGHT).toEqual({ small: 43, default: 47, large: 51 })
  })
})

describe('parseTitleBarColor', () => {
  it('accepts opaque hex and rgb() colours, normalised to #rrggbb', () => {
    expect(parseTitleBarColor('#FAFBFB')).toBe('#fafbfb')
    expect(parseTitleBarColor('#abc')).toBe('#aabbcc')
    expect(parseTitleBarColor(' rgb(20, 24, 27) ')).toBe('#14181b')
    expect(parseTitleBarColor('rgba(255,0,16,1)')).toBe('#ff0010')
  })

  it('rejects anything else', () => {
    for (const bad of [
      undefined,
      12,
      '',
      'red',
      '#abcd',
      '#gggggg',
      'rgb(256, 0, 0)',
      'rgba(0, 0, 0, 0.5)',
      'rgb(0 0 0)',
      'hsl(0, 0%, 0%)',
      'url(https://example.com)',
      `#${'a'.repeat(100)}`
    ]) {
      expect(parseTitleBarColor(bad), String(bad)).toBeNull()
    }
  })
})

describe('titleBarOverlay', () => {
  const colors = { color: '#ffffff', symbolColor: '#000000', height: 47 }

  it('scales the height by the page zoom, within bounds', () => {
    expect(titleBarOverlay(colors, 1)).toEqual(colors)
    expect(titleBarOverlay(colors, 1.25)).toEqual({ ...colors, height: 59 })
    expect(titleBarOverlay(colors, 0).height).toBe(47)
    expect(titleBarOverlay(colors, 0.1).height).toBe(MIN_TITLE_BAR_HEIGHT)
    expect(titleBarOverlay(colors, 10).height).toBe(MAX_TITLE_BAR_HEIGHT)
  })
})
