import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import type { ConnectionConfig } from '@shared/types/connection'
import { prepareForSave, tabOfField, validateConnection } from './draft'

function base(patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return { ...newConnectionConfig('id-1', new Date(0)), name: 'Local', ...patch }
}

describe('validateConnection', () => {
  it('accepts the defaults with a name', () => {
    expect(validateConnection(base())).toEqual({})
  })

  it('requires a name, a host and a valid port', () => {
    const errors = validateConnection(base({ name: ' ', hosts: [{ host: '', port: 70000 }] }))
    expect(errors).toEqual({
      name: 'validation.nameRequired',
      'host.0': 'validation.hostRequired',
      'port.0': 'validation.portInvalid'
    })
  })

  it('requires members and a name for replica sets', () => {
    expect(validateConnection(base({ kind: 'replicaSet', hosts: [] }))).toEqual({
      hosts: 'validation.membersRequired',
      replicaSetName: 'validation.replicaSetRequired'
    })
  })

  it('checks URIs, user names, SSH and timeouts', () => {
    const config = base({
      kind: 'uri',
      uri: 'http://x',
      auth: { mechanism: 'SCRAM-SHA-256' },
      ssh: { enabled: true, host: '', port: 0, username: '', auth: 'privateKey' },
      maxTimeMS: -1
    })
    expect(validateConnection(config)).toEqual({
      uri: 'validation.uriScheme',
      username: 'validation.usernameRequired',
      sshHost: 'validation.hostRequired',
      sshPort: 'validation.portInvalid',
      sshUsername: 'validation.usernameRequired',
      sshKeyFile: 'validation.keyFileRequired',
      maxTimeMS: 'validation.timeoutInvalid'
    })
    expect(tabOfField('sshKeyFile')).toBe('ssh')
    expect(tabOfField('username')).toBe('auth')
    expect(tabOfField('host.3')).toBe('general')
  })
})

describe('prepareForSave', () => {
  it('keeps one host for direct connections and trims values', () => {
    const { config } = prepareForSave(
      base({
        name: ' A ',
        group: '  ',
        hosts: [
          { host: ' h1 ', port: 1 },
          { host: 'h2', port: 2 }
        ],
        replicaSetName: 'rs0'
      }),
      {}
    )
    expect(config.name).toBe('A')
    expect(config.group).toBeUndefined()
    expect(config.hosts).toEqual([{ host: 'h1', port: 1 }])
    expect(config.replicaSetName).toBeUndefined()
  })

  it('moves URI credentials into auth and secrets', () => {
    const { config, secrets } = prepareForSave(
      base({
        kind: 'uri',
        uri: 'mongodb+srv://bob:s%40cret@cluster.example.net/?authSource=admin'
      }),
      { tlsKeyPassphrase: undefined, sshPassword: null }
    )
    expect(config.uri).toBe('mongodb+srv://cluster.example.net/?authSource=admin')
    expect(config.auth.username).toBe('bob')
    expect(config.auth.mechanism).not.toBe('none')
    expect(secrets).toEqual({ password: 's@cret', sshPassword: null })
  })

  it('drops auth fields when authentication is off', () => {
    const { config } = prepareForSave(
      base({ auth: { mechanism: 'none', username: 'x', authSource: 'y' } }),
      {}
    )
    expect(config.auth).toEqual({ mechanism: 'none' })
  })
})

describe('authentication mechanisms in the dialog', () => {
  it('requires what each mechanism needs', () => {
    expect(validateConnection(base({ auth: { mechanism: 'MONGODB-X509' } }))).toEqual({
      x509Certificate: 'validation.x509CertificateRequired'
    })
    expect(
      validateConnection(
        base({
          auth: { mechanism: 'MONGODB-X509' },
          tls: {
            enabled: true,
            certificateFile: '/c.pem',
            allowInvalidCertificates: false,
            allowInvalidHostnames: false
          }
        })
      )
    ).toEqual({})
    expect(validateConnection(base({ auth: { mechanism: 'GSSAPI' } }))).toEqual({
      username: 'validation.usernameRequired'
    })
    expect(
      validateConnection(
        base({ auth: { mechanism: 'MONGODB-AWS', aws: { source: 'environment' } } })
      )
    ).toEqual({})
    expect(
      validateConnection(
        base({
          auth: { mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'azure' } }
        })
      )
    ).toEqual({ oidcTokenResource: 'validation.tokenResourceRequired' })
    expect(tabOfField('x509Certificate')).toBe('auth')
    expect(tabOfField('oidcTokenResource')).toBe('auth')
  })

  it('moves a mechanism and its properties out of a URI', () => {
    const { config, secrets } = prepareForSave(
      base({
        kind: 'uri',
        uri: 'mongodb+srv://AKID:sk@cluster.example.net/?authMechanism=MONGODB-AWS&authMechanismProperties=AWS_SESSION_TOKEN:tok'
      }),
      {}
    )
    expect(config.uri).toBe('mongodb+srv://cluster.example.net/?authMechanism=MONGODB-AWS')
    expect(config.auth).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'accessKey' },
      username: 'AKID'
    })
    expect(secrets).toEqual({ password: 'sk', awsSessionToken: 'tok' })
  })

  it('keeps only the settings of the chosen mechanism', () => {
    const { config } = prepareForSave(
      base({
        auth: {
          mechanism: 'MONGODB-OIDC',
          username: 'stale',
          authSource: 'admin',
          oidc: { flow: 'machine', environment: 'k8s', tokenResource: 'x' }
        }
      }),
      {}
    )
    expect(config.auth).toEqual({
      mechanism: 'MONGODB-OIDC',
      oidc: { flow: 'machine', environment: 'k8s' }
    })
  })
})
