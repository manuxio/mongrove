import { Int32, Long } from 'bson'
import { describe, expect, it } from 'vitest'
import { toIpc } from '@shared/bson-serialize'
import type { IndexInfo } from '@shared/types/explorer'
import { formatIndexKey, indexBadges } from './index-format'

describe('formatIndexKey', () => {
  it('prints numeric directions and quoted special types', () => {
    expect(formatIndexKey(toIpc({ a: new Int32(1), b: -1 }))).toBe('{ a: 1, b: -1 }')
    expect(formatIndexKey(toIpc({ 'caller.number': 1 }))).toBe('{ "caller.number": 1 }')
    expect(formatIndexKey(toIpc({ $_ts: Long.fromInt(1) }))).toBe('{ "$_ts": 1 }')
    expect(formatIndexKey(toIpc({ '$**': 'text', loc: '2dsphere' }))).toBe(
      '{ "$**": "text", loc: "2dsphere" }'
    )
  })
})

describe('indexBadges', () => {
  it('lists the options in order', () => {
    const index: IndexInfo = {
      name: 'x',
      key: toIpc({ a: 1 }),
      unique: true,
      sparse: true,
      hidden: true,
      expireAfterSeconds: 3600,
      partialFilterExpression: toIpc({ a: { $gt: 1 } })
    }
    expect(indexBadges(index)).toEqual([
      { key: 'unique' },
      { key: 'sparse' },
      { key: 'ttl', seconds: 3600 },
      { key: 'partial' },
      { key: 'hidden' }
    ])
    expect(
      indexBadges({
        ...index,
        unique: false,
        sparse: false,
        hidden: false,
        expireAfterSeconds: undefined,
        partialFilterExpression: undefined
      })
    ).toEqual([])
  })
})
