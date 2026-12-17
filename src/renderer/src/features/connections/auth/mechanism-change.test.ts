import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import { withMechanism } from './mechanism-change'

const base = { ...newConnectionConfig('c1', new Date(0)), name: 'X' }

describe('withMechanism', () => {
  it('keeps the user name and gives the mechanism its defaults', () => {
    const scram = { ...base, auth: { mechanism: 'SCRAM-SHA-256' as const, username: 'u' } }
    expect(withMechanism(scram, 'MONGODB-AWS', false).auth).toEqual({
      mechanism: 'MONGODB-AWS',
      username: 'u',
      aws: { source: 'environment' }
    })
    expect(withMechanism(scram, 'GSSAPI', false).auth).toEqual({
      mechanism: 'GSSAPI',
      username: 'u',
      kerberos: {}
    })
  })

  it('turns TLS on for X.509', () => {
    const next = withMechanism(base, 'MONGODB-X509', false)
    expect(next.tls.enabled).toBe(true)
    expect(withMechanism(next, 'none', false).tls.enabled).toBe(true)
  })

  it('starts OIDC on the browser in the desktop app and on Azure in server mode', () => {
    expect(withMechanism(base, 'MONGODB-OIDC', false).auth.oidc).toEqual({ flow: 'browser' })
    expect(withMechanism(base, 'MONGODB-OIDC', true).auth.oidc).toEqual({
      flow: 'machine',
      environment: 'azure'
    })
  })
})
