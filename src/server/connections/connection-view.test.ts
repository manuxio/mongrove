import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import { emptySecretFlags, type ConnectionConfig } from '@shared/types/connection'
import type { CurrentUser } from '@shared/types/auth'
import { connectionViewFor } from './connection-view'

const USER: CurrentUser = { sub: 'bob', name: 'Bob', isAdmin: false }
const ADMIN: CurrentUser = { sub: 'alice', name: 'Alice', isAdmin: true }

function uriConfig(uri: string): ConnectionConfig {
  return { ...newConnectionConfig('c1', new Date(0)), name: 'C', kind: 'uri', hosts: [], uri }
}

describe('connectionViewFor', () => {
  it('shows users only the allowed, non-secret options of a connection string', () => {
    // A string saved before the allow list (or written by hand into the file).
    const config = uriConfig(
      'mongodb+srv://u@h.example.net/app?tlsCertificateKeyFilePassword=kp&authMechanismProperties=AWS_SESSION_TOKEN:tok&tlsCAFile=/srv/ca.pem&w=majority'
    )
    const view = connectionViewFor(USER, config, emptySecretFlags(), 'read')
    expect(view.config.uri).toBe('mongodb+srv://h.example.net/app?w=majority')
    const text = JSON.stringify(view)
    for (const secret of ['kp', 'tok', '/srv/ca.pem', 'u@']) expect(text).not.toContain(secret)
  })

  it('gives admins the configuration as saved', () => {
    const config = uriConfig('mongodb+srv://h.example.net/?w=1')
    expect(connectionViewFor(ADMIN, config, emptySecretFlags(), 'readwrite').config).toEqual(config)
  })
})
