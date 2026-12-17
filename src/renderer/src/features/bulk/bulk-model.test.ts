import { describe, expect, it } from 'vitest'
import { confirmBlocker, needsRunAnyway, type ConfirmInput } from './bulk-model'

const ready: ConfirmInput = {
  readOnly: false,
  busy: false,
  valid: true,
  previewKey: 'k1',
  currentKey: 'k1',
  matched: 3,
  typedName: null,
  typed: ''
}

describe('confirmBlocker', () => {
  it('allows confirming a fresh preview with matches', () => {
    expect(confirmBlocker(ready)).toBeNull()
  })

  it('blocks in the order the user meets the conditions', () => {
    expect(confirmBlocker({ ...ready, readOnly: true, busy: true })).toBe('locked')
    expect(confirmBlocker({ ...ready, busy: true, valid: false })).toBe('busy')
    expect(confirmBlocker({ ...ready, valid: false })).toBe('invalid')
    expect(confirmBlocker({ ...ready, currentKey: null })).toBe('invalid')
    expect(confirmBlocker({ ...ready, previewKey: null })).toBe('preview')
    expect(confirmBlocker({ ...ready, previewKey: 'k0' })).toBe('stale')
    expect(confirmBlocker({ ...ready, matched: 0 })).toBe('noMatch')
    expect(confirmBlocker({ ...ready, typedName: 'orders', typed: 'order' })).toBe('typed')
    expect(confirmBlocker({ ...ready, typedName: 'orders', typed: 'orders' })).toBeNull()
  })
})

describe('needsRunAnyway', () => {
  it('asks once per preview when the server refuses some sampled documents', () => {
    expect(needsRunAnyway(0, 'k1', null)).toBe(false)
    expect(needsRunAnyway(2, 'k1', null)).toBe(true)
    expect(needsRunAnyway(2, 'k1', 'k1')).toBe(false)
    // A new preview (other filter, change or sample) asks again.
    expect(needsRunAnyway(2, 'k2', 'k1')).toBe(true)
    expect(needsRunAnyway(2, null, null)).toBe(false)
  })
})
