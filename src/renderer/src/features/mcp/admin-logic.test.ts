import { describe, expect, it } from 'vitest'
import type { McpCredentialsOverview } from '@shared/types/mcp'
import { activityQuery, activityTarget, credentialRows } from './admin-logic'

describe('credential rows', () => {
  it('merges tokens and grants by user, newest first', () => {
    const overview: McpCredentialsOverview = {
      tokens: [
        {
          id: 't1',
          sub: 'bob',
          name: 'Laptop',
          createdAt: '2026-12-01T00:00:00Z',
          expiresAt: '2027-03-01T00:00:00Z',
          lastUsedAt: null,
          lastUsedBy: null,
          connectionIds: null,
          readOnly: false,
          hint: 'abcd'
        }
      ],
      grants: [
        {
          id: 'g1',
          sub: 'bob',
          clientId: 'client',
          clientName: 'Claude Code',
          createdAt: '2026-12-10T00:00:00Z',
          lastUsedAt: '2026-12-11T00:00:00Z'
        },
        {
          id: 'g2',
          sub: 'alice',
          clientId: 'client',
          clientName: 'Claude Desktop',
          createdAt: '2026-12-02T00:00:00Z',
          lastUsedAt: null
        }
      ]
    }
    expect(credentialRows(overview).map((row) => [row.kind, row.id, row.expiresAt])).toEqual([
      ['grant', 'g2', null],
      ['grant', 'g1', null],
      ['token', 't1', '2027-03-01T00:00:00Z']
    ])
  })
})

describe('activity', () => {
  it('builds the query from the filters', () => {
    expect(activityQuery({ sub: ' ', tool: '', outcome: 'all' })).toEqual({ limit: 200 })
    expect(activityQuery({ sub: ' bob ', tool: 'find', outcome: 'denied' })).toEqual({
      limit: 200,
      sub: 'bob',
      tool: 'find',
      outcome: 'denied'
    })
  })

  it('describes the target', () => {
    const name = (id: string): string => (id === 'c1' ? 'Staging' : id)
    expect(
      activityTarget({ connectionId: 'c1', database: 'shop', collection: 'orders' }, name)
    ).toBe('Staging › shop › orders')
    expect(activityTarget({ connectionId: null, database: null, collection: null }, name)).toBe('')
  })
})
