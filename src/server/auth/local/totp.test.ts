import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, hotp, otpauthUri, totpAt, totpStep, verifyTotp } from './totp'

// RFC 6238, Appendix B: the SHA-1 seed is the ASCII string "12345678901234567890".
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii')

describe('base32', () => {
  it('encodes and decodes the RFC 4648 test vectors (without padding)', () => {
    const vectors: [string, string][] = [
      ['', ''],
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI']
    ]
    for (const [plain, encoded] of vectors) {
      expect(base32Encode(Buffer.from(plain))).toBe(encoded)
      expect(base32Decode(encoded).toString()).toBe(plain)
    }
  })

  it('decodes case-insensitively, ignoring spaces, dashes and padding', () => {
    expect(base32Decode('mzxw 6ytb-oi======').toString()).toBe('foobar')
    expect(() => base32Decode('MZXW1')).toThrow()
  })

  it('round-trips random secrets', () => {
    const secret = Buffer.from('0123456789abcdef0123', 'utf8')
    expect(base32Decode(base32Encode(secret))).toEqual(secret)
  })
})

describe('HOTP (RFC 4226, Appendix D)', () => {
  it('matches the test values', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489'
    ]
    expected.forEach((code, counter) => expect(hotp(RFC_SECRET, counter)).toBe(code))
  })
})

describe('TOTP (RFC 6238, Appendix B, SHA-1)', () => {
  it('matches the 8-digit test vectors', () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130']
    ]
    for (const [seconds, code] of vectors) {
      expect(totpAt(RFC_SECRET, seconds * 1000, 8)).toBe(code)
    }
  })

  it('accepts the previous, current and next step, and refuses the others', () => {
    const now = 1_700_000_000_000
    const step = totpStep(now)
    for (const offset of [-1, 0, 1]) {
      expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + offset), now)).toBe(step + offset)
    }
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 2), now)).toBeNull()
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + 2), now)).toBeNull()
  })

  it('refuses a step already used (no replay) and malformed codes', () => {
    const now = 1_700_000_000_000
    const step = totpStep(now)
    const code = hotp(RFC_SECRET, step)
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull()
    expect(verifyTotp(RFC_SECRET, code, now, step - 1)).toBe(step)
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(step)
    expect(verifyTotp(RFC_SECRET, 'abcdef', now)).toBeNull()
    expect(verifyTotp(RFC_SECRET, '12345', now)).toBeNull()
  })
})

describe('otpauthUri', () => {
  it('carries the base32 secret, the issuer and the account', () => {
    const text = otpauthUri(RFC_SECRET, 'alice')
    expect(text.startsWith('otpauth://totp/Mongrove:alice?')).toBe(true)
    const uri = new URL(text)
    expect(uri.searchParams.get('secret')).toBe(base32Encode(RFC_SECRET))
    expect(uri.searchParams.get('issuer')).toBe('Mongrove')
    expect(uri.searchParams.get('digits')).toBe('6')
    expect(uri.searchParams.get('period')).toBe('30')
  })
})
