import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MCP_ERROR_CODES, MCP_TOKEN_PREFIX } from '@shared/types/mcp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ACCESS_TOKEN_TTL_MS,
  CREDENTIALS_FILE,
  GRANT_MAX_AGE_MS,
  McpCredentialStore,
  OAuthError
} from './credential-store'
import { isAllowedRedirectUri, matchesRedirectUri } from './redirect-uri'
import { hashToken, s256 } from './tokens'

const RESOURCE = 'http://localhost:8080/mcp'
const DAY = 24 * 60 * 60 * 1000
const VERIFIER = 'v'.repeat(43) + '-._~0123456789'

let dir: string
let clock: number
let store: McpCredentialStore

const newStore = (): McpCredentialStore =>
  new McpCredentialStore(dir, { now: () => clock, lastUseWriteDelayMs: 5 })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-mcp-cred-'))
  clock = Date.parse('2026-12-15T10:00:00.000Z')
  store = newStore()
  await store.load()
})

afterEach(async () => {
  await store.flush()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const fileText = (): Promise<string> => readFile(join(dir, CREDENTIALS_FILE), 'utf8')

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as { code?: string; error?: string }).code ?? (error as OAuthError).error
  }
  throw new Error('expected a rejection')
}

describe('personal access tokens', () => {
  it('stores only a hash and reports the restrictions of the token', async () => {
    const { token, value } = await store.createToken('bob', {
      name: ' Laptop ',
      expiresInDays: 90,
      connectionIds: ['c2', 'c1', 'c1'],
      readOnly: true
    })
    expect(value).toMatch(new RegExp(`^${MCP_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`))
    expect(token).toMatchObject({
      sub: 'bob',
      name: 'Laptop',
      connectionIds: ['c1', 'c2'],
      readOnly: true,
      hint: value.slice(-4),
      lastUsedAt: null,
      expiresAt: new Date(clock + 90 * DAY).toISOString()
    })
    const text = await fileText()
    expect(text).not.toContain(value)
    expect(text).toContain(hashToken(value))

    expect(store.authenticate(value, RESOURCE)).toEqual({
      kind: 'pat',
      sub: 'bob',
      credentialId: token.id,
      clientName: 'Laptop',
      connectionIds: ['c1', 'c2'],
      readOnly: true
    })
    expect(store.authenticate(`${value}x`, RESOURCE)).toBeNull()
    expect(store.authenticate('mgv_pat_unknown', RESOURCE)).toBeNull()
    expect(JSON.stringify(store.listTokens())).not.toContain(value)
  })

  it('survives a restart and records the last use', async () => {
    const { value } = await store.createToken('bob', {
      name: 'CLI',
      expiresInDays: 30,
      connectionIds: null,
      readOnly: false
    })
    const bearer = store.authenticate(value, RESOURCE)
    expect(bearer?.connectionIds).toBeNull()
    clock += 1000
    store.recordUse(bearer!, 'claude-code 2.1')
    await store.flush()
    const reloaded = newStore()
    await reloaded.load()
    expect(reloaded.authenticate(value, RESOURCE)?.sub).toBe('bob')
    expect(reloaded.listTokens('bob')[0]).toMatchObject({
      lastUsedAt: new Date(clock).toISOString(),
      lastUsedBy: 'claude-code 2.1'
    })
  })

  it('expires', async () => {
    const { value } = await store.createToken('bob', {
      name: 'Short',
      expiresInDays: 1,
      connectionIds: null,
      readOnly: false
    })
    clock += DAY - 1
    expect(store.authenticate(value, RESOURCE)).not.toBeNull()
    clock += 1
    expect(store.authenticate(value, RESOURCE)).toBeNull()
  })

  it('validates the request', async () => {
    const base = { name: 'x', expiresInDays: 90, connectionIds: null, readOnly: false }
    for (const request of [
      { ...base, name: '  ' },
      { ...base, name: 'n'.repeat(101) },
      { ...base, expiresInDays: 0 },
      { ...base, expiresInDays: 366 },
      { ...base, expiresInDays: 1.5 },
      { ...base, connectionIds: [''] }
    ]) {
      expect(await errorCode(store.createToken('bob', request))).toBe('errors:ipc.invalidRequest')
    }
    await expect(store.createToken('bob', { ...base, expiresInDays: 365 })).resolves.toBeDefined()
  })

  it('is revoked by its owner or an admin, never by another user', async () => {
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs]))
    const first = await store.createToken('bob', {
      name: 'a',
      expiresInDays: 90,
      connectionIds: null,
      readOnly: false
    })
    const second = await store.createToken('bob', {
      name: 'b',
      expiresInDays: 90,
      connectionIds: null,
      readOnly: false
    })
    expect(await errorCode(store.revokeToken(first.token.id, 'carol'))).toBe(
      MCP_ERROR_CODES.notFound
    )
    expect(await errorCode(store.revokeToken('nope', 'bob'))).toBe(MCP_ERROR_CODES.notFound)
    await store.revokeToken(first.token.id, 'bob')
    expect(store.authenticate(first.value, RESOURCE)).toBeNull()
    await store.revokeToken(second.token.id)
    expect(store.authenticate(second.value, RESOURCE)).toBeNull()
    expect(store.listTokens()).toEqual([])
    expect(changes).toEqual([['bob'], ['bob'], ['bob'], ['bob']])
  })
})

async function oauthTokens(
  sub: string,
  now = store,
  clientId?: string
): Promise<{ access: string; refresh: string; clientId: string }> {
  const client =
    clientId === undefined
      ? await now.registerClient('Client', ['http://127.0.0.1:5000/cb'])
      : { clientId }
  const params = {
    clientId: client.clientId,
    redirectUri: 'http://127.0.0.1:5000/cb',
    codeChallenge: s256(VERIFIER),
    resource: RESOURCE,
    state: null,
    scope: 'mcp'
  }
  const code = await now.issueCode(sub, params)
  const tokens = await now.exchangeCode({
    code,
    clientId: client.clientId,
    redirectUri: params.redirectUri,
    codeVerifier: VERIFIER
  })
  return { access: tokens.accessToken, refresh: tokens.refreshToken, clientId: client.clientId }
}

describe('OAuth tokens in the store', () => {
  it('binds access tokens to the resource and expires them after 1 hour', async () => {
    const { access } = await oauthTokens('bob')
    const bearer = store.authenticate(access, RESOURCE)
    expect(bearer).toMatchObject({
      kind: 'oauth',
      sub: 'bob',
      clientName: 'Client',
      connectionIds: null,
      readOnly: false
    })
    expect(store.authenticate(access, 'https://elsewhere.example/mcp')).toBeNull()
    expect(store.authenticate(access, `${RESOURCE}/`)).not.toBeNull()
    clock += ACCESS_TOKEN_TTL_MS
    expect(store.authenticate(access, RESOURCE)).toBeNull()
    expect(await fileText()).not.toContain(access)
  })

  it('refuses a reused code and revokes what it issued', async () => {
    const client = await store.registerClient('Client', ['https://app.example/cb'])
    const params = {
      clientId: client.clientId,
      redirectUri: 'https://app.example/cb',
      codeChallenge: s256(VERIFIER),
      resource: RESOURCE,
      state: 's',
      scope: 'mcp'
    }
    const code = await store.issueCode('bob', params)
    const exchange = (): Promise<unknown> =>
      store.exchangeCode({
        code,
        clientId: client.clientId,
        redirectUri: params.redirectUri,
        codeVerifier: VERIFIER
      })
    const tokens = (await exchange()) as { accessToken: string }
    expect(await errorCode(exchange())).toBe('invalid_grant')
    expect(store.authenticate(tokens.accessToken, RESOURCE)).toBeNull()
  })

  it('revokes every grant and token of a removed user', async () => {
    const { access, refresh } = await oauthTokens('bob')
    const pat = await store.createToken('bob', {
      name: 'a',
      expiresInDays: 90,
      connectionIds: null,
      readOnly: false
    })
    const other = await store.createToken('carol', {
      name: 'c',
      expiresInDays: 90,
      connectionIds: null,
      readOnly: false
    })
    await store.revokeAllFor('bob')
    expect(store.authenticate(access, RESOURCE)).toBeNull()
    expect(store.authenticate(pat.value, RESOURCE)).toBeNull()
    expect(await errorCode(store.refresh({ refreshToken: refresh }))).toBe('invalid_grant')
    expect(store.listGrants('bob')).toEqual([])
    expect(store.authenticate(other.value, RESOURCE)?.sub).toBe('carol')
  })

  it('refuses every credential of an inactive (removed, disabled) user', async () => {
    const inactive = new Set<string>()
    const gated = new McpCredentialStore(dir, {
      now: () => clock,
      lastUseWriteDelayMs: 5,
      isUserActive: (sub) => !inactive.has(sub)
    })
    await gated.load()
    const { access, refresh } = await oauthTokens('bob', gated)
    const pat = await gated.createToken('bob', {
      name: 'a',
      expiresInDays: 90,
      connectionIds: null,
      readOnly: false
    })
    expect(gated.authenticate(access, RESOURCE)?.sub).toBe('bob')
    expect(gated.authenticate(pat.value, RESOURCE)?.sub).toBe('bob')
    inactive.add('bob')
    expect(gated.authenticate(access, RESOURCE)).toBeNull()
    expect(gated.authenticate(pat.value, RESOURCE)).toBeNull()
    expect(await errorCode(gated.refresh({ refreshToken: refresh }))).toBe('invalid_grant')
    await gated.flush()
  })

  it('ends a grant 90 days after the user last authorized the client', async () => {
    const first = await oauthTokens('bob')
    let refresh = first.refresh
    // Refreshing keeps working within the 90 days...
    for (let day = 0; day < 80; day += 20) {
      clock += 20 * DAY
      const tokens = await store.refresh({ refreshToken: refresh })
      refresh = tokens.refreshToken
      expect(store.authenticate(tokens.accessToken, RESOURCE)?.sub).toBe('bob')
    }
    // ...but not past them: the user must sign in and consent again.
    clock += GRANT_MAX_AGE_MS - 80 * DAY
    expect(await errorCode(store.refresh({ refreshToken: refresh }))).toBe('invalid_grant')
    // Authorized again (same client, same grant): another 90 days.
    const again = await oauthTokens('bob', store, first.clientId)
    expect(store.listGrants('bob')).toHaveLength(1)
    expect(store.authenticate(again.access, RESOURCE)?.sub).toBe('bob')
    clock += 20 * DAY
    expect((await store.refresh({ refreshToken: again.refresh })).accessToken).toBeTruthy()
  })

  it('keeps one grant per user and client, revocable by its owner', async () => {
    const client = await store.registerClient('Client', ['https://app.example/cb'])
    const params = {
      clientId: client.clientId,
      redirectUri: 'https://app.example/cb',
      codeChallenge: s256(VERIFIER),
      resource: RESOURCE,
      state: null,
      scope: 'mcp'
    }
    await store.issueCode('bob', params)
    await store.issueCode('bob', params)
    const grants = store.listGrants('bob')
    expect(grants).toHaveLength(1)
    expect(store.findGrant('bob', client.clientId)?.id).toBe(grants[0]?.id)
    expect(await errorCode(store.revokeGrant(grants[0]!.id, 'carol'))).toBe(
      MCP_ERROR_CODES.notFound
    )
    await store.revokeGrant(grants[0]!.id, 'bob')
    expect(store.listGrants()).toEqual([])
  })
})

describe('redirect URIs', () => {
  it('allows https, loopback http and private-use schemes only', () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback',
      'http://localhost:3000/callback',
      'http://127.0.0.1/cb',
      'http://[::1]:8000/cb',
      'com.example.app:/oauth'
    ]) {
      expect(isAllowedRedirectUri(uri), uri).toBe(true)
    }
    for (const uri of [
      'http://example.com/cb',
      'https://app.example/cb#frag',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'myapp:/cb',
      'https://user:pw@app.example/cb',
      'not a url',
      ''
    ]) {
      expect(isAllowedRedirectUri(uri), uri).toBe(false)
    }
  })

  it('matches exactly, except for the port of loopback http URIs', () => {
    const registered = ['http://127.0.0.1:5000/cb', 'https://app.example/cb']
    expect(matchesRedirectUri(registered, 'https://app.example/cb')).toBe(true)
    expect(matchesRedirectUri(registered, 'https://app.example/cb2')).toBe(false)
    expect(matchesRedirectUri(registered, 'https://app.example:444/cb')).toBe(false)
    expect(matchesRedirectUri(registered, 'http://127.0.0.1:6123/cb')).toBe(true)
    expect(matchesRedirectUri(registered, 'http://127.0.0.1:6123/other')).toBe(false)
    expect(matchesRedirectUri(registered, 'http://localhost:5000/cb')).toBe(false)
  })
})

describe('dynamic client registration limits', () => {
  it('expires clients nobody granted after a day, and never pushes out recent ones', async () => {
    const old = await store.registerClient('Old', ['http://127.0.0.1/cb'])
    const granted = await store.registerClient('Granted', ['http://127.0.0.1/cb'])
    await store.issueCode('bob', {
      clientId: granted.clientId,
      redirectUri: 'http://127.0.0.1/cb',
      codeChallenge: s256(VERIFIER),
      resource: RESOURCE,
      state: null,
      scope: 'mcp'
    })
    clock += DAY + 1
    const fresh = await store.registerClient('Fresh', ['http://127.0.0.1/cb'])
    expect(store.getClient(old.clientId)).toBeUndefined()
    expect(store.getClient(granted.clientId)).toBeDefined()
    expect(store.getClient(fresh.clientId)).toBeDefined()
  })
})
