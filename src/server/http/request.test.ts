import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { languageFromAcceptLanguage, localeFromAcceptLanguage } from '../auth/language'
import { isSameOrigin, parseCookies, requestOrigin, safeNextPath } from './request'

function fakeRequest(headers: Record<string, string>, encrypted = false): IncomingMessage {
  return { headers, socket: { encrypted } } as unknown as IncomingMessage
}

describe('request helpers', () => {
  it('accepts only local return paths', () => {
    expect(safeNextPath('/db/shop?x=1#tab')).toBe('/db/shop?x=1#tab')
    for (const bad of [
      null,
      '',
      'https://evil.example/',
      '//evil.example',
      '/\\evil',
      'x',
      '/auth/logout',
      '/a\r\nSet-Cookie: x'
    ]) {
      expect(safeNextPath(bad), String(bad)).toBe('/')
    }
  })

  it('reads X-Forwarded-* only behind a trusted proxy', () => {
    const request = fakeRequest({
      host: 'mongrove:8080',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'mongrove.example.com'
    })
    expect(requestOrigin(request, false)).toBe('http://mongrove:8080')
    expect(requestOrigin(request, true)).toBe('https://mongrove.example.com')
    expect(requestOrigin(fakeRequest({}), true)).toBeUndefined()
  })

  it('checks the Origin, or the Referer without it', () => {
    const origin = 'https://mongrove.example.com'
    const alias = 'http://mongrove.lan'
    const allowed = new Set([origin, alias])
    expect(isSameOrigin(fakeRequest({ origin }), allowed)).toBe(true)
    expect(isSameOrigin(fakeRequest({ origin: alias }), allowed)).toBe(true)
    expect(isSameOrigin(fakeRequest({ origin: 'null' }), allowed)).toBe(false)
    expect(isSameOrigin(fakeRequest({ origin: 'https://evil.example' }), allowed)).toBe(false)
    expect(isSameOrigin(fakeRequest({ referer: `${origin}/auth/login` }), allowed)).toBe(true)
    expect(isSameOrigin(fakeRequest({ referer: `${alias}/auth/login` }), allowed)).toBe(true)
    expect(isSameOrigin(fakeRequest({ referer: 'https://evil.example/' }), allowed)).toBe(false)
    expect(isSameOrigin(fakeRequest({}), allowed)).toBe(false)
  })

  it('parses cookies', () => {
    expect([...parseCookies('a=1; mongrove_sid=abc; a=2; bad; c=%zz')]).toEqual([
      ['a', '1'],
      ['mongrove_sid', 'abc']
    ])
  })

  it('picks the page language from Accept-Language', () => {
    expect(languageFromAcceptLanguage('it-IT,it;q=0.9,en;q=0.8')).toBe('it')
    expect(languageFromAcceptLanguage('de-DE,en;q=0.5,it;q=0.9')).toBe('it')
    expect(languageFromAcceptLanguage('de-DE')).toBe('en')
    expect(languageFromAcceptLanguage(undefined)).toBe('en')
    expect(localeFromAcceptLanguage('it-IT,it;q=0.9')).toBe('it-IT')
    expect(localeFromAcceptLanguage('<script>')).toBe('en')
  })
})
