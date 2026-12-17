import { describe, expect, it } from 'vitest'
import { allowPermission, isAppUrl } from './web-permissions'

const DEV = 'http://localhost:5173'

describe('web permissions', () => {
  it('recognises the app pages', () => {
    expect(isAppUrl('file:///C:/app/out/renderer/index.html')).toBe(true)
    expect(isAppUrl('file://')).toBe(true)
    expect(isAppUrl('http://localhost:5173/', DEV)).toBe(true)
    expect(isAppUrl('http://localhost:5173/')).toBe(false)
    expect(isAppUrl('http://localhost:5174/', DEV)).toBe(false)
    expect(isAppUrl('https://example.com/', DEV)).toBe(false)
    expect(isAppUrl('not a url', DEV)).toBe(false)
  })

  it('grants only the clipboard, only to the app pages', () => {
    const page = 'file:///C:/app/out/renderer/index.html'
    expect(allowPermission('clipboard-sanitized-write', page)).toBe(true)
    expect(allowPermission('clipboard-read', page)).toBe(true)
    expect(allowPermission('clipboard-read', 'https://example.com/')).toBe(false)
    for (const permission of [
      'media',
      'geolocation',
      'notifications',
      'midi',
      'hid',
      'serial',
      'usb',
      'openExternal',
      'fullscreen',
      'display-capture'
    ]) {
      expect(allowPermission(permission, page), permission).toBe(false)
    }
  })
})
