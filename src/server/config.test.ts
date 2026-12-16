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
  it('adds the aliases of MONGROVE_EXTRA_ORIGINS to the allowed origins', () => {
    const config = loadConfig(
      {
        MONGROVE_SECRET_KEY: key,
        MONGROVE_AUTH: 'mock',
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

  it('reads every variable', () => {
    const config = loadConfig(
      {
        MONGROVE_PORT: '9000',
        MONGROVE_PUBLIC_URL: 'https://mongrove.example.com/',
        MONGROVE_DATA_DIR: '/var/lib/mongrove',
        MONGROVE_SECRET_KEY: key,
        MONGROVE_AUTH: 'mock',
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
})
