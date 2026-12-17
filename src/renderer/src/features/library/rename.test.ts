import { describe, expect, it } from 'vitest'
import { MAX_SAVED_QUERY_NAME_LENGTH } from '@shared/types/library'
import { renameError, type NamedEntry } from './rename'

const own = (id: string, name: string, collection = 'orders'): NamedEntry => ({
  id,
  name,
  scope: 'collection',
  database: 'shop',
  collection
})
const global = (id: string, name: string): NamedEntry => ({
  id,
  name,
  scope: 'global',
  database: null,
  collection: null
})

describe('renameError', () => {
  const failed = own('a', 'Failed')
  const lateUsers = own('c', 'Late', 'users')
  const recent = global('g', 'Recent')
  const entries = [failed, own('b', 'Late'), lateUsers, recent]

  it('accepts a new name, the same name and surrounding spaces', () => {
    expect(renameError(failed, 'Failed today', entries)).toBeNull()
    expect(renameError(failed, 'Failed', entries)).toBeNull()
    expect(renameError(failed, '  Failed  ', entries)).toBeNull()
  })

  it('refuses empty and too long names', () => {
    expect(renameError(failed, '   ', entries)).toBe('required')
    expect(renameError(failed, 'x'.repeat(MAX_SAVED_QUERY_NAME_LENGTH + 1), entries)).toBe(
      'tooLong'
    )
  })

  it('refuses a name taken in the same scope and collection only', () => {
    expect(renameError(failed, 'Late', entries)).toBe('taken')
    expect(renameError(lateUsers, 'Failed', entries)).toBeNull()
    // A global and a collection entry may share a name.
    expect(renameError(failed, 'Recent', entries)).toBeNull()
    expect(renameError(recent, 'Late', entries)).toBeNull()
    expect(renameError(global('h', 'x'), 'Recent', entries)).toBe('taken')
  })
})
