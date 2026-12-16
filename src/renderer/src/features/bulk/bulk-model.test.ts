import { toIpc } from '@shared/bson-serialize'
import type { BulkPreviewResponse } from '@shared/types/bulk'
import { describe, expect, it } from 'vitest'
import { confirmBlocker, textsKey, validateBulkTexts, type ConfirmInput } from './bulk-model'

const response = (matchedCount: number): BulkPreviewResponse => ({
  matchedCount,
  emptyFilter: false,
  samples: toIpc([]),
  durationMs: 1
})

const texts = { filter: '{ a: 1 }', update: '{ $set: { b: 2 } }' }
const ready: ConfirmInput = {
  kind: 'update',
  texts,
  preview: { key: textsKey('update', texts), response: response(3) },
  readOnly: false,
  typedName: null,
  typed: '',
  busy: false
}

describe('validateBulkTexts', () => {
  it('validates the filter, and the update only for updates', () => {
    expect(validateBulkTexts('update', texts).valid).toBe(true)
    expect(validateBulkTexts('update', { ...texts, update: '{ b: 2 }' }).valid).toBe(false)
    expect(validateBulkTexts('delete', { filter: '{}', update: 'not valid' }).valid).toBe(true)
    expect(validateBulkTexts('delete', { filter: '{ a: ', update: '' }).valid).toBe(false)
  })
})

describe('confirmBlocker', () => {
  it('allows confirming a fresh preview with matches', () => {
    expect(confirmBlocker(ready)).toBeNull()
  })

  it('blocks in the order the user meets the conditions', () => {
    expect(confirmBlocker({ ...ready, readOnly: true })).toBe('locked')
    expect(confirmBlocker({ ...ready, busy: true })).toBe('busy')
    expect(confirmBlocker({ ...ready, preview: null })).toBe('preview')
    expect(confirmBlocker({ ...ready, texts: { ...texts, filter: '{}' } })).toBe('stale')
    expect(confirmBlocker({ ...ready, texts: { ...texts, update: '{ $unset: { b: 1 } }' } })).toBe(
      'stale'
    )
    expect(
      confirmBlocker({
        ...ready,
        preview: { key: textsKey('update', texts), response: response(0) }
      })
    ).toBe('noMatch')
    expect(confirmBlocker({ ...ready, typedName: 'orders', typed: 'order' })).toBe('typed')
    expect(confirmBlocker({ ...ready, typedName: 'orders', typed: 'orders' })).toBeNull()
  })

  it('ignores the update text for deletes', () => {
    const key = textsKey('delete', texts)
    expect(textsKey('delete', { ...texts, update: 'x' })).toBe(key)
  })
})
