import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from './config'

const key = randomBytes(32).toString('base64')
const defaults = { staticDir: '/app/out/web' }

function problemsOf(env: Record<string, string>): string[] {
  try {
    loadConfig(env, defaults)
  } catch (error) {
    if (error instanceof ConfigError) return error.problems
    throw error
  }
  return []
}

describe('loadConfig', () => {
  it('reads the shared state database settings (absent by default)', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    expect(loadConfig(base, defaults).state).toBeUndefined()
    const uri = 'mongodb://mongrove:pa55@state-0.state:27017/?replicaSet=rs0'
    expect(loadConfig({ ...base, MONGROVE_STATE_MONGODB_URI: uri }, defaults).state).toEqual({
      uri,
      database: 'mongrove_state',
      pollMs: 2000
    })
    const fromFile = loadConfig(
      {
        ...base,
        MONGROVE_STATE_MONGODB_URI_FILE: '/run/secrets/state',
        MONGROVE_STATE_DATABASE: 'team_state',
        MONGROVE_STATE_POLL_MS: '500'
      },
      { ...defaults, readFile: (path) => (path === '/run/secrets/state' ? `${uri}\n` : '') }
    )
    expect(fromFile.state).toEqual({ uri, database: 'team_state', pollMs: 500 })
  })

  it('refuses invalid state database settings without showing the URI', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    const problems = problemsOf({
      ...base,
      MONGROVE_STATE_MONGODB_URI: 'postgres://user:s3cret@db',
      MONGROVE_STATE_DATABASE: 'bad name',
      MONGROVE_STATE_POLL_MS: '5'
    })
    expect(problems).toHaveLength(3)
    expect(problems.join('\n')).not.toContain('s3cret')
    expect(
      problemsOf({
        ...base,
        MONGROVE_STATE_MONGODB_URI: 'mongodb://a',
        MONGROVE_STATE_MONGODB_URI_FILE: '/x'
      })
    ).toEqual([
      'Set either MONGROVE_STATE_MONGODB_URI or MONGROVE_STATE_MONGODB_URI_FILE, not both'
    ])
  })

  it('adds the aliases of MONGROVE_EXTRA_ORIGINS to the allowed origins', () => {
    const config = loadConfig(
      {
        MONGROVE_SECRET_KEY: key,
        MONGROVE_AUTH: 'mock',
        MONGROVE_ALLOW_MOCK: 'true',
        MONGROVE_PUBLIC_URL: 'http://mongrove.lan',
        MONGROVE_EXTRA_ORIGINS: ' https://mongrove.example.com/ , ,http://10.0.0.1:8080'
      },
      defaults
    )
    expect(config.publicOrigin).toBe('http://mongrove.lan')
    expect([...config.allowedOrigins]).toEqual([
      'http://mongrove.lan',
      'https://mongrove.example.com',
      'http://10.0.0.1:8080'
    ])
  })

  it('refuses extra origins that are not bare http(s) URLs', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    for (const bad of ['mongrove.example.com', 'ftp://x.example', 'https://x.example/app']) {
      expect(problemsOf({ ...base, MONGROVE_EXTRA_ORIGINS: bad })).toEqual([
        `MONGROVE_EXTRA_ORIGINS: "${bad}" must be an http:// or https:// URL without a path`
      ])
    }
  })

  it('refuses the mock sign-in off loopback unless MONGROVE_ALLOW_MOCK=true', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    for (const url of ['http://localhost:8080', 'http://127.0.0.1:9000', 'http://[::1]:8080']) {
      expect(problemsOf({ ...base, MONGROVE_PUBLIC_URL: url })).toEqual([])
    }
    const remote = problemsOf({ ...base, MONGROVE_PUBLIC_URL: 'https://mongrove.example.com' })
    expect(remote).toHaveLength(1)
    expect(remote[0]).toContain('MONGROVE_AUTH=mock')
    expect(remote[0]).toContain('https://mongrove.example.com')
    expect(remote[0]).toContain('MONGROVE_ALLOW_MOCK=true')
    // A non-loopback alias exposes the server just the same.
    expect(
      problemsOf({ ...base, MONGROVE_EXTRA_ORIGINS: 'http://10.0.0.1:8080' }).join()
    ).toContain('http://10.0.0.1:8080')
    expect(
      problemsOf({
        ...base,
        MONGROVE_PUBLIC_URL: 'https://mongrove.example.com',
        MONGROVE_ALLOW_MOCK: 'true'
      })
    ).toEqual([])
    expect(
      problemsOf({ ...base, MONGROVE_PUBLIC_URL: 'http://0.0.0.0:8080', MONGROVE_ALLOW_MOCK: 'no' })
        .length
    ).toBe(2)
    // Other providers ignore the switch.
    expect(
      problemsOf({
        MONGROVE_SECRET_KEY: key,
        MONGROVE_AUTH: 'local',
        MONGROVE_LOCAL_ADMIN: 'admin',
        MONGROVE_PUBLIC_URL: 'https://mongrove.example.com'
      })
    ).toEqual([])
  })

  it('reads a minimal configuration with defaults', () => {
    const config = loadConfig({ MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }, defaults)
    expect(config.port).toBe(8080)
    expect(config.publicOrigin).toBe('http://localhost:8080')
    expect([...config.allowedOrigins]).toEqual(['http://localhost:8080'])
    expect(config.dataDir).toBe('/data')
    expect(config.secretKey.length).toBe(32)
    expect(config.cookieSecure).toBe(false)
    expect(config.trustProxy).toBe(false)
    expect(config.mockUsers).toEqual([])
    expect([...config.admins]).toEqual([])
    expect(config.staticDir).toBe('/app/out/web')
  })

  it('reads the maxTimeMS ceiling (default 2 minutes, 0 = none) and validates it', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    expect(loadConfig(base, defaults).maxTimeMSCeiling).toBe(120_000)
    expect(loadConfig({ ...base, MONGROVE_MAX_TIME_MS: '30000' }, defaults).maxTimeMSCeiling).toBe(
      30_000
    )
    expect(loadConfig({ ...base, MONGROVE_MAX_TIME_MS: '0' }, defaults).maxTimeMSCeiling).toBe(0)
    for (const bad of ['-1', '500', '1.5', 'soon']) {
      expect(problemsOf({ ...base, MONGROVE_MAX_TIME_MS: bad })).toHaveLength(1)
    }
  })

  it('reads every variable', () => {
    const config = loadConfig(
      {
        MONGROVE_PORT: '9000',
        MONGROVE_PUBLIC_URL: 'https://mongrove.example.com/',
        MONGROVE_DATA_DIR: '/var/lib/mongrove',
        MONGROVE_SECRET_KEY: key,
        MONGROVE_AUTH: 'mock',
        MONGROVE_ALLOW_MOCK: 'true',
        MONGROVE_MOCK_USERS:
          '[{"sub":"alice","name":"Alice","email":"a@example.com"},' +
          '{"sub":"bob","groups":["devs","dba","devs"]},' +
          '{"sub":"carol","groups":[" CN=DBA,OU=Groups,DC=example,DC=com "]}]',
        MONGROVE_ADMINS: ' alice , ,carol',
        MONGROVE_ADMIN_GROUPS: 'dba, ops.team',
        MONGROVE_TRUST_PROXY: 'true'
      },
      defaults
    )
    expect(config.port).toBe(9000)
    expect(config.publicOrigin).toBe('https://mongrove.example.com')
    expect(config.cookieSecure).toBe(true)
    expect(config.trustProxy).toBe(true)
    expect(config.dataDir).toBe('/var/lib/mongrove')
    expect(config.mockUsers).toEqual([
      { sub: 'alice', name: 'Alice', email: 'a@example.com' },
      { sub: 'bob', name: 'bob', groups: ['dba', 'devs'] },
      // Any string is a claim value (trimmed), not only group ids.
      { sub: 'carol', name: 'carol', groups: ['CN=DBA,OU=Groups,DC=example,DC=com'] }
    ])
    expect([...config.admins]).toEqual(['alice', 'carol'])
    expect([...config.adminGroups]).toEqual(['dba', 'ops.team'])
  })

  it('reads MONGROVE_TRUSTED_PROXIES, only with MONGROVE_TRUST_PROXY', () => {
    const base = { MONGROVE_AUTH: 'mock', MONGROVE_SECRET_KEY: key }
    expect(loadConfig(base, defaults).trustedProxies).toBeUndefined()
    const hops = loadConfig(
      { ...base, MONGROVE_TRUST_PROXY: 'true', MONGROVE_TRUSTED_PROXIES: '2' },
      defaults
    )
    expect(hops.trustedProxies).toEqual({ hops: 2 })
    const list = loadConfig(
      { ...base, MONGROVE_TRUST_PROXY: 'true', MONGROVE_TRUSTED_PROXIES: '10.0.0.0/8,::1' },
      defaults
    )
    expect(list.trustedProxies).toMatchObject({ text: '10.0.0.0/8,::1' })
    expect(problemsOf({ ...base, MONGROVE_TRUSTED_PROXIES: '1' }).join()).toContain(
      'needs MONGROVE_TRUST_PROXY=true'
    )
    expect(
      problemsOf({ ...base, MONGROVE_TRUST_PROXY: 'true', MONGROVE_TRUSTED_PROXIES: 'x' }).join()
    ).toContain('MONGROVE_TRUSTED_PROXIES')
  })

  it('refuses to start without a valid secret key, and never echoes it', () => {
    expect(problemsOf({ MONGROVE_AUTH: 'mock' }).join()).toContain(
      'MONGROVE_SECRET_KEY is required'
    )
    const short = Buffer.from('too-short').toString('base64')
    const problems = problemsOf({ MONGROVE_AUTH: 'mock', MONGROVE_SECRET_KEY: short })
    expect(problems.join()).toContain('exactly 32 bytes')
    expect(problems.join()).not.toContain(short)
  })

  it('refuses a missing or unknown MONGROVE_AUTH', () => {
    expect(problemsOf({ MONGROVE_SECRET_KEY: key }).join()).toContain('MONGROVE_AUTH is required')
    expect(problemsOf({ MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'ldap' }).join()).toContain(
      'not supported'
    )
  })

  it('reports every problem at once', () => {
    const problems = problemsOf({
      MONGROVE_PORT: 'eighty',
      MONGROVE_PUBLIC_URL: 'ftp://x',
      MONGROVE_MOCK_USERS: '{',
      MONGROVE_COOKIE_SECURE: 'maybe'
    })
    expect(problems.length).toBeGreaterThanOrEqual(6)
  })

  it('validates mock users', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    expect(problemsOf({ ...base, MONGROVE_MOCK_USERS: '[{"name":"x"}]' }).join()).toContain('.sub')
    expect(
      problemsOf({ ...base, MONGROVE_MOCK_USERS: '[{"sub":"a"},{"sub":"a"}]' }).join()
    ).toContain('duplicate')
    expect(
      problemsOf({ ...base, MONGROVE_MOCK_USERS: '[{"sub":"a","groups":["", 3]}]' }).join()
    ).toContain('.groups')
    expect(
      problemsOf({
        ...base,
        MONGROVE_MOCK_USERS: JSON.stringify([{ sub: 'a', groups: ['x'.repeat(257)] }])
      }).join()
    ).toContain('.groups')
    expect(
      problemsOf({ ...base, MONGROVE_MOCK_USERS: '[{"sub":"a","groups":"dba"}]' }).join()
    ).toContain('.groups')
  })

  it('validates admin groups', () => {
    const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock' }
    expect(problemsOf({ ...base, MONGROVE_ADMIN_GROUPS: 'dba,Admins' }).join()).toContain(
      'MONGROVE_ADMIN_GROUPS: "Admins"'
    )
    expect([...loadConfig(base, defaults).adminGroups]).toEqual([])
  })

  describe('MONGROVE_AUTH=oidc', () => {
    const base = {
      MONGROVE_SECRET_KEY: key,
      MONGROVE_AUTH: 'oidc',
      MONGROVE_PUBLIC_URL: 'https://mongrove.example.com',
      MONGROVE_OIDC_ISSUER: 'https://login.example.com/realms/main',
      MONGROVE_OIDC_CLIENT_ID: 'mongrove'
    }

    it('reads the defaults', () => {
      const config = loadConfig(base, defaults)
      expect(config.auth).toBe('oidc')
      expect(config.oidc).toEqual({
        issuer: 'https://login.example.com/realms/main',
        clientId: 'mongrove',
        tokenAuthMethod: 'auto',
        scopes: ['openid', 'profile', 'email'],
        redirectUri: 'https://mongrove.example.com/auth/callback',
        postLogoutRedirectUri: 'https://mongrove.example.com/auth/signed-out',
        logout: 'provider',
        clockToleranceSeconds: 30,
        allowHttp: false,
        groups: {
          claim: 'groups',
          source: 'both',
          separator: 'auto',
          field: 'name',
          case: 'preserve'
        }
      })
    })

    it('reads every OIDC variable', () => {
      const config = loadConfig(
        {
          ...base,
          MONGROVE_OIDC_CLIENT_SECRET: ' s3cret ',
          MONGROVE_OIDC_TOKEN_AUTH_METHOD: 'client_secret_post',
          MONGROVE_OIDC_SCOPES: 'openid email groups',
          MONGROVE_OIDC_LOGOUT: 'local',
          MONGROVE_OIDC_CLOCK_TOLERANCE: '120',
          MONGROVE_OIDC_GROUPS_CLAIM: 'realm_access.roles',
          MONGROVE_OIDC_GROUPS_SOURCE: 'id_token',
          MONGROVE_OIDC_GROUPS_SEPARATOR: ' ',
          MONGROVE_OIDC_GROUPS_FIELD: 'displayName',
          MONGROVE_OIDC_GROUPS_CASE: 'lower',
          MONGROVE_OIDC_GROUPS_PATTERN: '^CN=([^,]+)'
        },
        defaults
      )
      expect(config.oidc).toMatchObject({
        clientSecret: 's3cret',
        tokenAuthMethod: 'client_secret_post',
        scopes: ['openid', 'email', 'groups'],
        logout: 'local',
        clockToleranceSeconds: 120,
        groups: {
          claim: 'realm_access.roles',
          source: 'id_token',
          separator: ' ',
          field: 'displayName',
          case: 'lower',
          pattern: /^CN=([^,]+)/
        }
      })
    })

    it('reads the client secret from a file, and never echoes it', () => {
      const config = loadConfig(
        { ...base, MONGROVE_OIDC_CLIENT_SECRET_FILE: '/run/secrets/oidc' },
        { ...defaults, readFile: (path) => (path === '/run/secrets/oidc' ? 'from-file\n' : '') }
      )
      expect(config.oidc?.clientSecret).toBe('from-file')
      const unreadable = problemsOf({ ...base, MONGROVE_OIDC_CLIENT_SECRET_FILE: '/missing' })
      expect(unreadable.join()).toContain('cannot read the file /missing')
      const both = problemsOf({
        ...base,
        MONGROVE_OIDC_CLIENT_SECRET: 'top-secret',
        MONGROVE_OIDC_CLIENT_SECRET_FILE: '/run/secrets/oidc'
      })
      expect(both.join()).toContain('not both')
      expect(both.join()).not.toContain('top-secret')
    })

    it('requires the issuer and the client id', () => {
      const problems = problemsOf({ MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'oidc' })
      expect(problems.join()).toContain('MONGROVE_OIDC_ISSUER is required')
      expect(problems.join()).toContain('MONGROVE_OIDC_CLIENT_ID is required')
    })

    it('allows a plain-http issuer only on loopback or with MONGROVE_OIDC_ALLOW_HTTP', () => {
      expect(
        problemsOf({ ...base, MONGROVE_OIDC_ISSUER: 'http://keycloak:8080/realms/x' }).join()
      ).toContain('must be https://')
      const allowed = loadConfig(
        {
          ...base,
          MONGROVE_OIDC_ISSUER: 'http://keycloak:8080/realms/x',
          MONGROVE_OIDC_ALLOW_HTTP: 'true'
        },
        defaults
      )
      expect(allowed.oidc?.allowHttp).toBe(true)
      const loopback = loadConfig(
        { ...base, MONGROVE_OIDC_ISSUER: 'http://127.0.0.1:8114' },
        defaults
      )
      expect(loopback.oidc?.allowHttp).toBe(true)
      expect(problemsOf({ ...base, MONGROVE_OIDC_ISSUER: 'login.example.com' }).join()).toContain(
        'MONGROVE_OIDC_ISSUER must be'
      )
    })

    it('validates scopes, enumerations, the clock tolerance and the pattern', () => {
      const problems = problemsOf({
        ...base,
        MONGROVE_OIDC_SCOPES: 'profile email',
        MONGROVE_OIDC_GROUPS_SOURCE: 'access_token',
        MONGROVE_OIDC_GROUPS_CASE: 'upper',
        MONGROVE_OIDC_LOGOUT: 'never',
        MONGROVE_OIDC_TOKEN_AUTH_METHOD: 'client_secret_basic',
        MONGROVE_OIDC_CLOCK_TOLERANCE: '9999',
        MONGROVE_OIDC_GROUPS_PATTERN: '(a)(b)'
      }).join('\n')
      expect(problems).toContain('MONGROVE_OIDC_SCOPES must include "openid"')
      expect(problems).toContain(
        'MONGROVE_OIDC_GROUPS_SOURCE must be one of: id_token, userinfo, both'
      )
      expect(problems).toContain('MONGROVE_OIDC_GROUPS_CASE must be one of: preserve, lower')
      expect(problems).toContain('MONGROVE_OIDC_LOGOUT must be one of')
      expect(problems).toContain('client_secret_basic needs a client secret')
      expect(problems).toContain('MONGROVE_OIDC_CLOCK_TOLERANCE')
      expect(problems).toContain('exactly one capture group')
      expect(problemsOf({ ...base, MONGROVE_OIDC_GROUPS_PATTERN: '([' }).join()).toContain(
        'not a valid regular expression'
      )
    })

    it('ignores the OIDC variables with the mock provider', () => {
      const config = loadConfig(
        { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'mock', MONGROVE_OIDC_GROUPS_CASE: 'upper' },
        defaults
      )
      expect(config.oidc).toBeUndefined()
    })
  })
})

describe('MONGROVE_AUTH=local', () => {
  const base = { MONGROVE_SECRET_KEY: key, MONGROVE_AUTH: 'local' }

  it('needs MONGROVE_LOCAL_ADMIN, a valid username', () => {
    expect(problemsOf(base).join()).toContain('MONGROVE_LOCAL_ADMIN is required')
    expect(problemsOf({ ...base, MONGROVE_LOCAL_ADMIN: 'not valid!' }).join()).toContain(
      'MONGROVE_LOCAL_ADMIN must be a username'
    )
    expect(
      problemsOf({ ...base, MONGROVE_LOCAL_ADMIN_RESET: 'maybe', MONGROVE_LOCAL_ADMIN: 'a' })
    ).toEqual(['MONGROVE_LOCAL_ADMIN_RESET must be "true" or "false"'])
  })

  it('lowercases the administrator, makes them an admin and ignores the mock users', () => {
    const config = loadConfig(
      {
        ...base,
        MONGROVE_LOCAL_ADMIN: ' Admin ',
        MONGROVE_ADMINS: 'ops',
        MONGROVE_MOCK_USERS: '{not json'
      },
      defaults
    )
    expect(config.auth).toBe('local')
    expect(config.local).toEqual({ admin: 'admin', reset: false })
    expect([...config.admins].sort()).toEqual(['admin', 'ops'])
    expect(config.mockUsers).toEqual([])
  })

  it('reads the reset switch', () => {
    const config = loadConfig(
      { ...base, MONGROVE_LOCAL_ADMIN: 'admin', MONGROVE_LOCAL_ADMIN_RESET: 'true' },
      defaults
    )
    expect(config.local?.reset).toBe(true)
  })
})
