import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ServerResponse } from 'node:http'
import { PAGE_CSP, PERMISSIONS_POLICY, appCsp, setSecurityHeaders } from './security-headers'

/** Directive name → value of a CSP string. */
function directives(csp: string): Map<string, string> {
  return new Map(
    csp
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name = '', ...values] = part.split(/\s+/)
        return [name, values.join(' ')]
      })
  )
}

/** The CSP of the desktop renderer, from the meta element of src/renderer/index.html. */
function desktopCsp(): string {
  const html = readFileSync(resolve(import.meta.dirname, '../../renderer/index.html'), 'utf8')
  const match = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)
  if (!match?.[1]) throw new Error('No CSP meta element in index.html')
  return match[1]
}

describe('appCsp', () => {
  const csp = directives(appCsp(['http://localhost:8080', 'https://mongrove.example']))

  it('is the desktop CSP plus the WebSocket origins, frame-ancestors and form-action', () => {
    const desktop = directives(desktopCsp())
    for (const [name, value] of desktop) {
      if (name === 'connect-src') continue
      // The desktop's GridFS media protocol is the only difference (features/gridfs.md).
      expect(csp.get(name), name).toBe(value.replace(/ mongrove-media:/g, ''))
    }
    expect(csp.get('connect-src')).toBe("'self' ws://localhost:8080 wss://mongrove.example")
    expect(csp.get('frame-ancestors')).toBe("'none'")
    expect(csp.get('form-action')).toBe("'self'")
    expect([...csp.keys()].sort()).toEqual(
      [...desktop.keys(), 'frame-ancestors', 'form-action'].sort()
    )
  })

  it('allows GridFS images and media from the same origin only; the desktop adds its scheme', () => {
    expect(csp.get('media-src')).toBe("'self'")
    expect(csp.get('img-src')).toBe("'self' data: blob:")
    const desktop = directives(desktopCsp())
    expect(desktop.get('media-src')).toBe("'self' mongrove-media:")
    expect(desktop.get('img-src')).toBe("'self' data: blob: mongrove-media:")
  })

  it('allows only bundled scripts and workers (SmartShell Monaco worker)', () => {
    expect(csp.get('script-src')).toBe("'self'")
    expect(csp.get('worker-src')).toBe("'self'")
    expect(csp.get('object-src')).toBe("'none'")
  })
})

describe('PAGE_CSP', () => {
  it('allows no script', () => {
    const page = directives(PAGE_CSP)
    expect(page.get('default-src')).toBe("'none'")
    expect(page.has('script-src')).toBe(false)
  })
})

describe('setSecurityHeaders', () => {
  it('sends a Permissions-Policy that turns off unused features and keeps the clipboard', () => {
    const headers = new Map<string, string>()
    const response = {
      setHeader: (name: string, value: string) => headers.set(name, value)
    } as unknown as ServerResponse
    setSecurityHeaders(response, PAGE_CSP)
    expect(headers.get('Permissions-Policy')).toBe(PERMISSIONS_POLICY)
    expect(PERMISSIONS_POLICY).toContain('camera=()')
    expect(PERMISSIONS_POLICY).toContain('microphone=()')
    expect(PERMISSIONS_POLICY).toContain('clipboard-write=(self)')
  })
})
