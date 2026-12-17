import { describe, expect, it } from 'vitest'
import type { AuthConfig } from '../types/connection'
import {
  allowsUsername,
  normalizeAuth,
  requiresPassword,
  requiresUsername,
  usesAmbientIdentity,
  usesExternalSource,
  usesOidcBrowser,
  usesPassword,
  usesSessionToken
} from './auth-mechanisms'

describe('auth mechanism rules', () => {
  it('knows which mechanisms need a user name and a password', () => {
    const cases: [AuthConfig, boolean, boolean][] = [
      [{ mechanism: 'none' }, false, false],
      [{ mechanism: 'SCRAM-SHA-256' }, true, true],
      [{ mechanism: 'MONGODB-X509' }, false, false],
      [{ mechanism: 'PLAIN' }, true, true],
      [{ mechanism: 'GSSAPI' }, true, true],
      [{ mechanism: 'MONGODB-AWS', aws: { source: 'environment' } }, false, false],
      [{ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' } }, true, true],
      [{ mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }, false, false]
    ]
    for (const [auth, user, password] of cases) {
      expect([auth.mechanism, requiresUsername(auth)]).toEqual([auth.mechanism, user])
      expect([auth.mechanism, usesPassword(auth)]).toEqual([auth.mechanism, password])
    }
  })

  it('requires a stored password only where it cannot be left out', () => {
    expect(requiresPassword({ mechanism: 'DEFAULT', username: 'u' })).toBe(true)
    expect(requiresPassword({ mechanism: 'PLAIN', username: 'u' })).toBe(true)
    // Kerberos may use the ticket of the computer.
    expect(requiresPassword({ mechanism: 'GSSAPI', username: 'u@R' })).toBe(false)
    expect(requiresPassword({ mechanism: 'MONGODB-X509', username: 'CN=x' })).toBe(false)
    expect(
      requiresPassword({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'K' })
    ).toBe(true)
  })

  it('allows a user name with OIDC only for the browser and Azure', () => {
    expect(allowsUsername({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } })).toBe(true)
    expect(
      allowsUsername({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'azure' } })
    ).toBe(true)
    expect(
      allowsUsername({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'k8s' } })
    ).toBe(false)
    expect(allowsUsername({ mechanism: 'MONGODB-AWS' })).toBe(false)
  })

  it('classifies identities and sources', () => {
    expect(usesExternalSource('SCRAM-SHA-1')).toBe(false)
    expect(usesExternalSource('PLAIN')).toBe(true)
    expect(usesAmbientIdentity({ mechanism: 'GSSAPI' })).toBe(true)
    expect(usesAmbientIdentity({ mechanism: 'MONGODB-AWS' })).toBe(true)
    expect(usesAmbientIdentity({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' } })).toBe(
      false
    )
    expect(usesAmbientIdentity({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } })).toBe(
      false
    )
    expect(usesOidcBrowser({ mechanism: 'MONGODB-OIDC' })).toBe(true)
    expect(usesSessionToken({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' } })).toBe(true)
  })
})

describe('normalizeAuth', () => {
  it('keeps only the fields of the mechanism', () => {
    expect(
      normalizeAuth({
        mechanism: 'PLAIN',
        username: ' ldap-user ',
        authSource: 'admin',
        kerberos: { serviceName: 'x' }
      })
    ).toEqual({ mechanism: 'PLAIN', username: 'ldap-user' })
    expect(normalizeAuth({ mechanism: 'none', username: 'u' })).toEqual({ mechanism: 'none' })
    expect(normalizeAuth({ mechanism: 'SCRAM-SHA-1', username: 'u', authSource: ' db ' })).toEqual({
      mechanism: 'SCRAM-SHA-1',
      username: 'u',
      authSource: 'db'
    })
  })

  it('normalizes Kerberos, AWS and OIDC settings', () => {
    expect(
      normalizeAuth({
        mechanism: 'GSSAPI',
        username: 'u@EXAMPLE.COM',
        kerberos: { serviceName: ' ', serviceRealm: ' R ', canonicalizeHostName: 'none' }
      })
    ).toEqual({ mechanism: 'GSSAPI', username: 'u@EXAMPLE.COM', kerberos: { serviceRealm: 'R' } })
    expect(normalizeAuth({ mechanism: 'MONGODB-AWS', username: 'K' })).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'environment' }
    })
    expect(
      normalizeAuth({
        mechanism: 'MONGODB-OIDC',
        username: 'u',
        oidc: { flow: 'machine', environment: 'k8s', tokenResource: 'r', trustedEndpoint: true }
      })
    ).toEqual({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'k8s' } })
    expect(
      normalizeAuth({
        mechanism: 'MONGODB-OIDC',
        oidc: { flow: 'browser', environment: 'gcp', trustedEndpoint: true }
      })
    ).toEqual({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser', trustedEndpoint: true } })
  })
})
