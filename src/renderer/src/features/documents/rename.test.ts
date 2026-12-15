import { describe, expect, it } from 'vitest'
import { renameBlock } from './rename'

describe('renameBlock', () => {
  it('refuses the top-level _id only', () => {
    expect(renameBlock(['_id'], false)).toBe('id')
    expect(renameBlock(['customer', '_id'], false)).toBeNull()
  })

  it('refuses array elements and the document itself', () => {
    expect(renameBlock(['tags', '0'], true)).toBe('arrayElement')
    expect(renameBlock([], false)).toBe('document')
  })

  it('allows other fields', () => {
    expect(renameBlock(['customerId'], false)).toBeNull()
  })
})
