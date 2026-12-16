import { describe, expect, it } from 'vitest'
import { confirmBlocker, type ConfirmInput } from './bulk-model'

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
