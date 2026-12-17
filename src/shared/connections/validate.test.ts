/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access --
   these tests build deliberately invalid, loosely typed configurations. */
import { describe, expect, it } from 'vitest'
import type { ConnectionConfig } from '../types/connection'
import { newConnectionConfig } from './defaults'
import {
  ConnectionValidationError,
  validateConnectionConfig,
  validateMcpSettings,
  validateSecretsPatch
} from './validate'

function valid(): ConnectionConfig {
  return { ...newConnectionConfig('abc-123', new Date('2026-01-01T00:00:00Z')), name: 'Local' }
}

/** A deep copy with `mutate` applied, typed loosely to build invalid input. */
function variant(mutate: (c: Record<string, any>) => void): unknown {
  const copy = structuredClone(valid()) as unknown as Record<string, any>
  mutate(copy)
  return copy
}

function invalid(input: unknown, path: string): void {
  try {
    validateConnectionConfig(input)
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectionValidationError)
    expect((error as ConnectionValidationError).path).toBe(path)
    return
  }
  throw new Error(`expected ${path} to be rejected`)
}

describe('validateConnectionConfig', () => {
  it('accepts the defaults with a name', () => {
    expect(validateConnectionConfig(valid())).toEqual(valid())
  })

  it('drops unknown fields and trims the name', () => {
    const result = validateConnectionConfig(
      variant((c) => {
        c['extra'] = 1
        c['name'] = '  Local  '
        c['auth']['password'] = 'leak'
      })
    )
    expect(result).toEqual(valid())
    expect(JSON.stringify(result)).not.toContain('leak')
  })

  it('accepts a complete configuration', () => {
    const input = variant((c) => {
      c['kind'] = 'replicaSet'
      c['replicaSetName'] = 'rs0'
      c['hosts'] = [
        { host: 'a.example', port: 27017 },
        { host: '::1', port: 27018 }
      ]
      c['group'] = 'Team'
      c['auth'] = { mechanism: 'SCRAM-SHA-256', username: 'bob', authSource: 'admin' }
      c['tls'] = {
        enabled: true,
        caFile: '/ca.pem',
        certificateFile: '/c.pem',
        keyFile: '/k.pem',
        allowInvalidCertificates: true,
        allowInvalidHostnames: false
      }
      c['ssh'] = {
        enabled: true,
        host: 'bastion',
        port: 2222,
        username: 'me',
        auth: 'privateKey',
        privateKeyFile: '/id'
      }
      c['maxTimeMS'] = 5000
      c['appearance']['color'] = '#c0392b'
      c['appearance']['environment'] = 'production'
      c['lastConnectedAt'] = '2026-02-01T00:00:00.000Z'
    })
    expect(validateConnectionConfig(input)).toEqual(input)
  })

  it('reads a missing warning bar colour as the environment colour (older files)', () => {
    const old = variant((c) => delete c['appearance']['warningBarColor'])
    expect(validateConnectionConfig(old)).toEqual(valid())
    expect(valid().appearance.warningBarColor).toBe('environment')
  })

  it('accepts every warning bar colour choice', () => {
    for (const choice of ['environment', 'connection', '#8e44ad', '#c0392b']) {
      const input = variant((c) => (c['appearance']['warningBarColor'] = choice))
      expect(validateConnectionConfig(input)).toEqual(input)
    }
  })

  it('rejects a warning bar colour outside the choices', () => {
    for (const choice of ['red', '#123456', null, 7]) {
      invalid(
        variant((c) => (c['appearance']['warningBarColor'] = choice)),
        'appearance.warningBarColor'
      )
    }
  })

  it('migrates the tintWorkspace boolean of older files to workspaceColor', () => {
    const old = (tint: boolean | undefined): unknown =>
      variant((c) => {
        delete c['appearance']['workspaceColor']
        if (tint !== undefined) c['appearance']['tintWorkspace'] = tint
      })
    expect(validateConnectionConfig(old(true)).appearance.workspaceColor).toEqual({
      style: 'tint',
      strength: 12
    })
    expect(validateConnectionConfig(old(false)).appearance.workspaceColor).toEqual({
      style: 'none',
      strength: 12
    })
    expect(validateConnectionConfig(old(undefined))).toEqual(valid())
    expect(JSON.stringify(validateConnectionConfig(old(true)))).not.toContain('tintWorkspace')
  })

  it('accepts every workspace colour style and strengths from 0 to 40', () => {
    for (const style of ['none', 'line', 'border', 'tint']) {
      for (const strength of [0, 12, 40]) {
        const input = variant((c) => (c['appearance']['workspaceColor'] = { style, strength }))
        expect(validateConnectionConfig(input)).toEqual(input)
      }
    }
  })

  it('rejects an invalid workspace colour', () => {
    const set = (value: unknown): unknown =>
      variant((c) => (c['appearance']['workspaceColor'] = value))
    invalid(set('tint'), 'appearance.workspaceColor')
    invalid(set({ style: 'glow', strength: 12 }), 'appearance.workspaceColor.style')
    for (const strength of [-2, 41, 12.5, '12', undefined]) {
      invalid(set({ style: 'tint', strength }), 'appearance.workspaceColor.strength')
    }
  })

  it('rejects invalid values', () => {
    invalid(null, 'config')
    invalid('x', 'config')
    invalid(
      variant((c) => (c['id'] = '')),
      'id'
    )
    invalid(
      variant((c) => (c['id'] = '../x')),
      'id'
    )
    invalid(
      variant((c) => (c['name'] = '   ')),
      'name'
    )
    invalid(
      variant((c) => (c['kind'] = 'cluster')),
      'kind'
    )
    invalid(
      variant((c) => (c['hosts'] = [])),
      'hosts'
    )
    invalid(
      variant((c) => (c['hosts'] = [{ host: 'a', port: 0 }])),
      'hosts[0].port'
    )
    invalid(
      variant((c) => (c['hosts'] = [{ host: 'a', port: 65536 }])),
      'hosts[0].port'
    )
    invalid(
      variant((c) => (c['hosts'] = [{ host: 'a', port: 1.5 }])),
      'hosts[0].port'
    )
    invalid(
      variant((c) => (c['hosts'] = [{ host: 'a b', port: 1 }])),
      'hosts[0].host'
    )
    invalid(
      variant((c) => (c['hosts'] = [{ host: 'a/b', port: 1 }])),
      'hosts[0].host'
    )
    invalid(
      variant((c) => (c['kind'] = 'replicaSet')),
      'replicaSetName'
    )
    invalid(
      variant((c) => (c['kind'] = 'uri')),
      'uri'
    )
    invalid(
      variant((c) => {
        c['kind'] = 'uri'
        c['uri'] = 'mongodb://u:p@h'
      }),
      'uri'
    )
    invalid(
      variant((c) => {
        c['kind'] = 'uri'
        c['uri'] = 'http://h'
      }),
      'uri'
    )
    invalid(
      variant((c) => (c['auth'] = { mechanism: 'MONGODB-CR' })),
      'auth.mechanism'
    )
    invalid(
      variant((c) => (c['auth'] = { mechanism: 'PLAIN' })),
      'auth.username'
    )
    invalid(
      variant((c) => (c['auth'] = { mechanism: 'DEFAULT' })),
      'auth.username'
    )
    invalid(
      variant((c) => (c['tls']['enabled'] = 'yes')),
      'tls.enabled'
    )
    invalid(
      variant((c) => (c['tls']['keyFile'] = '/k')),
      'tls.keyFile'
    )
    invalid(
      variant((c) => (c['ssh']['port'] = 0)),
      'ssh.port'
    )
    invalid(
      variant((c) => (c['ssh']['enabled'] = true)),
      'ssh.host'
    )
    invalid(
      variant(
        (c) => (c['ssh'] = { enabled: true, host: 'h', port: 22, username: '', auth: 'password' })
      ),
      'ssh.username'
    )
    invalid(
      variant(
        (c) =>
          (c['ssh'] = { enabled: true, host: 'h', port: 22, username: 'u', auth: 'privateKey' })
      ),
      'ssh.privateKeyFile'
    )
    invalid(
      variant((c) => (c['readPreference'] = 'any')),
      'readPreference'
    )
    invalid(
      variant((c) => (c['maxTimeMS'] = -1)),
      'maxTimeMS'
    )
    invalid(
      variant((c) => (c['appearance']['color'] = '#123456')),
      'appearance.color'
    )
    invalid(
      variant((c) => (c['appearance']['environment'] = 'prod')),
      'appearance.environment'
    )
    invalid(
      variant((c) => (c['appearance']['warningBar']['title'] = 1)),
      'appearance.warningBar.title'
    )
    invalid(
      variant((c) => (c['createdAt'] = 'yesterday')),
      'createdAt'
    )
  })
})

describe('validateSecretsPatch', () => {
  it('accepts strings and nulls for known names', () => {
    expect(validateSecretsPatch({ password: 'p', sshPassword: null })).toEqual({
      password: 'p',
      sshPassword: null
    })
    expect(validateSecretsPatch(undefined)).toEqual({})
  })

  it('rejects unknown names and non-strings', () => {
    expect(() => validateSecretsPatch({ token: 'x' })).toThrow(ConnectionValidationError)
    expect(() => validateSecretsPatch({ password: 1 })).toThrow(ConnectionValidationError)
    expect(() => validateSecretsPatch([])).toThrow(ConnectionValidationError)
  })
})

describe('validateMcpSettings: query_history', () => {
  it('reads settings saved before the switch existed as off', () => {
    const old = { level: 'read', databases: { mode: 'all', names: [] }, confirmWrites: true }
    expect(validateMcpSettings(old, 'test').queryHistory).toBe(false)
  })

  it('keeps an explicit choice and refuses non-booleans', () => {
    expect(validateMcpSettings({ level: 'read', queryHistory: true }, 'test').queryHistory).toBe(
      true
    )
    expect(() => validateMcpSettings({ queryHistory: 'yes' }, 'test')).toThrow(
      ConnectionValidationError
    )
  })
})

describe('validateConnectionConfig: authentication mechanisms', () => {
  const withAuth = (auth: unknown): unknown => variant((c) => (c['auth'] = auth))
  const authOf = (auth: unknown): unknown => validateConnectionConfig(withAuth(auth)).auth

  it('accepts every mechanism with its settings', () => {
    expect(authOf({ mechanism: 'MONGODB-X509' })).toEqual({ mechanism: 'MONGODB-X509' })
    expect(authOf({ mechanism: 'PLAIN', username: 'l', authSource: 'admin' })).toEqual({
      mechanism: 'PLAIN',
      username: 'l'
    })
    expect(
      authOf({
        mechanism: 'GSSAPI',
        username: 'u@R',
        kerberos: { serviceName: ' svc ', canonicalizeHostName: 'forwardAndReverse', x: 1 }
      })
    ).toEqual({
      mechanism: 'GSSAPI',
      username: 'u@R',
      kerberos: { serviceName: 'svc', canonicalizeHostName: 'forwardAndReverse' }
    })
    expect(authOf({ mechanism: 'MONGODB-AWS' })).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'environment' }
    })
    expect(
      authOf({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' })
    ).toEqual({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' })
    expect(
      authOf({
        mechanism: 'MONGODB-OIDC',
        oidc: { flow: 'machine', environment: 'gcp', tokenResource: 'aud' }
      })
    ).toEqual({
      mechanism: 'MONGODB-OIDC',
      oidc: { flow: 'machine', environment: 'gcp', tokenResource: 'aud' }
    })
    expect(
      authOf({
        mechanism: 'MONGODB-OIDC',
        username: 'u',
        oidc: { flow: 'browser', trustedEndpoint: true }
      })
    ).toEqual({
      mechanism: 'MONGODB-OIDC',
      username: 'u',
      oidc: { flow: 'browser', trustedEndpoint: true }
    })
  })

  it('rejects incomplete or unknown settings', () => {
    invalid(withAuth({ mechanism: 'GSSAPI' }), 'auth.username')
    invalid(
      withAuth({ mechanism: 'GSSAPI', username: 'u', kerberos: { canonicalizeHostName: 'yes' } }),
      'auth.kerberos.canonicalizeHostName'
    )
    invalid(withAuth({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' } }), 'auth.username')
    invalid(withAuth({ mechanism: 'MONGODB-AWS', aws: { source: 'vault' } }), 'auth.aws.source')
    invalid(
      withAuth({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine' } }),
      'auth.oidc.environment'
    )
    invalid(
      withAuth({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'azure' } }),
      'auth.oidc.tokenResource'
    )
    invalid(withAuth({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'device' } }), 'auth.oidc.flow')
  })

  it('accepts the session token secret', () => {
    expect(validateSecretsPatch({ awsSessionToken: 'tok' })).toEqual({ awsSessionToken: 'tok' })
  })
})

describe('validateConnectionConfig: connection string options', () => {
  const withUri = (uri: string, mutate: (c: Record<string, any>) => void = () => undefined) =>
    variant((c) => {
      c['kind'] = 'uri'
      c['uri'] = uri
      mutate(c)
    })

  it('accepts the allowed options', () => {
    const input = withUri('mongodb+srv://h.example.net/app?retryWrites=true&w=majority')
    expect(validateConnectionConfig(input)).toEqual(input)
  })

  it('refuses files, secrets, authentication, TLS checks and proxies in the string', () => {
    for (const option of [
      'tlsCAFile=/etc/passwd',
      'tlsCertificateKeyFile=/etc/key.pem',
      'tlsCertificateKeyFilePassword=kp',
      'authMechanismProperties=AWS_SESSION_TOKEN:tok',
      'authMechanism=MONGODB-AWS',
      'tlsInsecure=true',
      'tlsAllowInvalidCertificates=true',
      'proxyHost=evil.example',
      'tlsCRLFile=/etc/shadow'
    ]) {
      invalid(withUri(`mongodb://a,b/?w=1&${option}`), 'uri')
    }
  })

  it('converts strings saved by older versions when loading', () => {
    const input = withUri(
      'mongodb://a,b/?tls=true&tlsCAFile=/ca.pem&tlsCertificateKeyFilePassword=kp&authMechanism=MONGODB-AWS&proxyHost=p&w=1'
    )
    const config = validateConnectionConfig(input, { legacyUri: 'load' })
    expect(config.uri).toBe('mongodb://a,b/?w=1')
    expect(config.tls.caFile).toBe('/ca.pem')
    expect(config.auth).toEqual({ mechanism: 'MONGODB-AWS', aws: { source: 'environment' } })
    // The secret is never kept, in the string or elsewhere in the configuration.
    expect(JSON.stringify(config)).not.toContain('kp')
  })

  it('refuses unsupported options in imported files but maps the others', () => {
    expect(() =>
      validateConnectionConfig(withUri('mongodb://a,b/?proxyHost=p'), { legacyUri: 'import' })
    ).toThrow(ConnectionValidationError)
    const config = validateConnectionConfig(withUri('mongodb://a,b/?tlsCAFile=/ca.pem'), {
      legacyUri: 'import'
    })
    expect(config.uri).toBe('mongodb://a,b/')
    expect(config.tls.caFile).toBe('/ca.pem')
  })
})
