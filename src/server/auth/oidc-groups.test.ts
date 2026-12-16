import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OIDC_GROUPS,
  captureGroupCount,
  extractGroups,
  lookupClaim,
  type OidcGroupsSettings
} from './oidc-groups'

const settings = (overrides: Partial<OidcGroupsSettings> = {}): OidcGroupsSettings => ({
  ...DEFAULT_OIDC_GROUPS,
  ...overrides
})

describe('lookupClaim', () => {
  it('prefers an exact top-level name, then follows a dotted path', () => {
    const claims = {
      'https://example.com/groups': ['a'],
      realm_access: { roles: ['r1', 'r2'] },
      resource_access: { mongrove: { roles: ['c1'] } },
      'a.b': 'exact',
      a: { b: 'path' }
    }
    expect(lookupClaim(claims, 'https://example.com/groups')).toEqual(['a'])
    expect(lookupClaim(claims, 'realm_access.roles')).toEqual(['r1', 'r2'])
    expect(lookupClaim(claims, 'resource_access.mongrove.roles')).toEqual(['c1'])
    expect(lookupClaim(claims, 'a.b')).toBe('exact')
    expect(lookupClaim(claims, 'realm_access.missing')).toBeUndefined()
    expect(lookupClaim(claims, 'groups')).toBeUndefined()
    expect(lookupClaim(undefined, 'groups')).toBeUndefined()
  })

  it('does not walk into arrays or inherited properties', () => {
    expect(lookupClaim({ list: [{ x: 1 }] }, 'list.0')).toBeUndefined()
    expect(lookupClaim({}, 'constructor')).toBeUndefined()
    expect(lookupClaim({ a: {} }, 'a.toString')).toBeUndefined()
  })
})

describe('extractGroups', () => {
  it('reads an array of strings, trimmed, without empties and duplicates, sorted', () => {
    const { groups } = extractGroups(
      { idToken: { groups: [' devs ', 'dba', '', 'devs', 'dba '] } },
      settings()
    )
    expect(groups).toEqual(['dba', 'devs'])
  })

  it('splits a single string with the automatic separator (commas, semicolons, spaces)', () => {
    const { groups } = extractGroups({ idToken: { groups: 'a, b;c  d\te' } }, settings())
    expect(groups).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('splits a single string with a fixed separator', () => {
    const { groups } = extractGroups(
      { idToken: { groups: 'CN=A,OU=X|CN=B,OU=X' } },
      settings({ separator: '|' })
    )
    expect(groups).toEqual(['CN=A,OU=X', 'CN=B,OU=X'])
  })

  it('reads an array of objects through the field, counting what it ignores', () => {
    const { groups, report } = extractGroups(
      {
        idToken: {
          groups: [{ displayName: 'DBA', id: 1 }, { displayName: 'Ops' }, { id: 2 }, 42, ['x']]
        }
      },
      settings({ field: 'displayName' })
    )
    expect(groups).toEqual(['DBA', 'Ops'])
    expect(report.ignoredTypes).toBe(3)
  })

  it('ignores a claim of another type', () => {
    const { groups, report } = extractGroups({ idToken: { groups: 7 } }, settings())
    expect(groups).toEqual([])
    expect(report.ignoredTypes).toBe(1)
  })

  it('merges the ID token and UserInfo with "both", or reads only one source', () => {
    const sources = { idToken: { groups: ['a', 'b'] }, userinfo: { groups: 'b c' } }
    expect(extractGroups(sources, settings()).groups).toEqual(['a', 'b', 'c'])
    expect(extractGroups(sources, settings({ source: 'id_token' })).groups).toEqual(['a', 'b'])
    expect(extractGroups(sources, settings({ source: 'userinfo' })).groups).toEqual(['b', 'c'])
  })

  it('extracts with the pattern (LDAP common name, Keycloak path) and drops non-matches', () => {
    const dn = extractGroups(
      {
        idToken: {
          groups: ['CN=DBA,OU=Groups,DC=example,DC=com', 'CN=Devs,OU=Groups,DC=example', 'plain']
        }
      },
      settings({ pattern: /^CN=([^,]+)/ })
    )
    expect(dn.groups).toEqual(['DBA', 'Devs'])
    expect(dn.report.unmatched).toBe(1)
    const path = extractGroups(
      { idToken: { groups: ['/team/dba', '/team/devs'] } },
      settings({ pattern: /([^/]+)$/ })
    )
    expect(path.groups).toEqual(['dba', 'devs'])
  })

  it('lowercases after the pattern with case "lower", and keeps the case by default', () => {
    const claims = { idToken: { groups: ['CN=DBA,OU=G', 'cn=dba,ou=g', 'CN=Ops,OU=G'] } }
    expect(extractGroups(claims, settings({ pattern: /^(?:CN|cn)=([^,]+)/ })).groups).toEqual([
      'DBA',
      'Ops',
      'dba'
    ])
    expect(
      extractGroups(claims, settings({ pattern: /^(?:CN|cn)=([^,]+)/, case: 'lower' })).groups
    ).toEqual(['dba', 'ops'])
  })

  it('drops values over 256 characters and keeps at most 500', () => {
    const many = Array.from({ length: 520 }, (_, i) => `g${String(i).padStart(3, '0')}`)
    const { groups, report } = extractGroups(
      { idToken: { groups: ['x'.repeat(257), ...many] } },
      settings()
    )
    expect(groups).toHaveLength(500)
    expect(report.tooLong).toBe(1)
    expect(report.overLimit).toBe(20)
    // A long raw value is fine when the pattern extracts a short name.
    const long = `CN=dba,${'OU=x,'.repeat(60)}DC=com`
    expect(long.length).toBeGreaterThan(256)
    expect(
      extractGroups({ idToken: { groups: [long] } }, settings({ pattern: /^CN=([^,]+)/ })).groups
    ).toEqual(['dba'])
  })

  it('reads a nested claim path', () => {
    const { groups } = extractGroups(
      { idToken: { realm_access: { roles: ['admin', 'user'] } } },
      settings({ claim: 'realm_access.roles' })
    )
    expect(groups).toEqual(['admin', 'user'])
  })
})

describe('captureGroupCount', () => {
  it('counts capture groups, not non-capturing ones', () => {
    expect(captureGroupCount('^CN=([^,]+)')).toBe(1)
    expect(captureGroupCount('(?:a|b)(c)')).toBe(1)
    expect(captureGroupCount('abc')).toBe(0)
    expect(captureGroupCount('(a)(b)')).toBe(2)
  })
})
