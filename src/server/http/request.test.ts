import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { languageFromAcceptLanguage, localeFromAcceptLanguage } from '../auth/language'
import {
  clientAddress,
  isSameOrigin,
  parseCookies,
  parseTrustedProxies,
  requestOrigin,
  safeNextPath,
  type TrustedProxies
} from './request'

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
      '/a\r\nSet-Cookie: x',
      '/\t/evil.example',
      '/\t\t/evil.example/path',
      '/\n/evil.example',
      '/x\u0000y',
      '/x\u007fy',
      '/\\/evil.example',
      '/./\\evil.example',
      '/auth',
      '/api/x',
      '/a/../auth/logout',
      '/%2e%2e/auth/logout'
    ]) {
      expect(safeNextPath(bad), JSON.stringify(bad)).toBe('/')
    }
    // Normalized like a browser would.
    expect(safeNextPath('/a/./b/../c?q=1#h', 'https://mongrove.example.com')).toBe('/a/c?q=1#h')
    expect(safeNextPath('/a b', 'https://mongrove.example.com')).toBe('/a%20b')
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

  it('takes the right-most address that is not a trusted proxy', () => {
    const request = (forwarded: string | undefined, socket = '10.0.0.9'): IncomingMessage =>
      ({
        headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
        socket: { remoteAddress: socket }
      }) as unknown as IncomingMessage
    const proxies = (raw: string): TrustedProxies => {
      const parsed = parseTrustedProxies(raw)
      if (typeof parsed === 'string') throw new Error(parsed)
      return parsed
    }
    const forwarded = request('1.2.3.4, 5.6.7.8')
    expect(clientAddress(forwarded, null)).toBe('10.0.0.9')
    expect(clientAddress(forwarded, { hops: 1 })).toBe('5.6.7.8')
    expect(clientAddress(forwarded, { hops: 2 })).toBe('1.2.3.4')
    expect(clientAddress(forwarded, { hops: 5 })).toBe('1.2.3.4')
    expect(clientAddress(request(undefined), { hops: 1 })).toBe('10.0.0.9')
    // A CDN (203.0.113.0/24) in front of the ingress (10.0.0.0/8): the client spoofed 6.6.6.6.
    const chain = request('6.6.6.6, 198.51.100.7, 203.0.113.5', '::ffff:10.0.0.9')
    expect(clientAddress(chain, proxies('10.0.0.0/8, 203.0.113.0/24'))).toBe('198.51.100.7')
    expect(clientAddress(chain, proxies('10.0.0.9'))).toBe('203.0.113.5')
    expect(clientAddress(request('10.1.1.1'), proxies('10.0.0.0/8'))).toBe('10.1.1.1')
    expect(clientAddress(request('2001:db8::1', '::1'), proxies('::1/128'))).toBe('2001:db8::1')
  })

  it('parses MONGROVE_TRUSTED_PROXIES', () => {
    expect(parseTrustedProxies('2')).toEqual({ hops: 2 })
    expect(parseTrustedProxies(' 10.0.0.0/8 , ::1 ')).toMatchObject({ text: '10.0.0.0/8,::1' })
    for (const bad of ['0', '11', '', 'x', '10.0.0.0/33', '::/129', '10.0.0.1/8/1', 'a/8']) {
      expect(typeof parseTrustedProxies(bad), bad).toBe('string')
    }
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
