import { describe, expect, it } from 'vitest'
import { SPLASH_BACKGROUND, SPLASH_CSP, splashHtml, splashTheme } from './splash-content'

describe('splashTheme', () => {
  it('follows a saved light or dark theme whatever the OS uses', () => {
    expect(splashTheme(JSON.stringify({ theme: 'dark' }), false)).toBe('dark')
    expect(splashTheme(JSON.stringify({ theme: 'light' }), true)).toBe('light')
  })

  it('follows the OS with the system theme', () => {
    expect(splashTheme(JSON.stringify({ theme: 'system' }), true)).toBe('dark')
    expect(splashTheme(JSON.stringify({ theme: 'system' }), false)).toBe('light')
  })

  it('follows the OS when settings are missing, corrupted or invalid', () => {
    expect(splashTheme(undefined, true)).toBe('dark')
    expect(splashTheme('{{{', false)).toBe('light')
    expect(splashTheme(JSON.stringify({ theme: 'purple' }), true)).toBe('dark')
    expect(splashTheme('null', false)).toBe('light')
  })
})

describe('splashHtml', () => {
  it('uses the background and logo of the theme', () => {
    const dark = splashHtml('dark')
    const light = splashHtml('light')
    expect(dark).toContain(SPLASH_BACKGROUND.dark)
    expect(dark).toContain('#E6ECEA')
    expect(light).toContain(SPLASH_BACKGROUND.light)
    expect(light).toContain('#1B1F23')
  })

  it('has a strict CSP and no script', () => {
    const html = splashHtml('light')
    expect(html).toContain(`content="${SPLASH_CSP}"`)
    expect(SPLASH_CSP).toContain("default-src 'none'")
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain('<svg')
  })
})
