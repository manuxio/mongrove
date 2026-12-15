import { describe, expect, it } from 'vitest'
import { resultKeyAction, type ResultKeyContext, type ResultKeyEvent } from './shortcuts'

const key = (k: string, extra: Partial<ResultKeyEvent> = {}): ResultKeyEvent => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...extra
})
const context = (extra: Partial<ResultKeyContext> = {}): ResultKeyContext => ({
  editable: true,
  oneSelected: true,
  deletable: 1,
  fromButton: false,
  ...extra
})

describe('result shortcuts', () => {
  it('deletes the selection with Delete when unlocked', () => {
    expect(resultKeyAction(key('Delete'), context())).toBe('delete')
    expect(resultKeyAction(key('Delete', { shiftKey: true }), context())).toBe('delete')
  })

  it('offers to unlock when Delete is pressed in a locked tab', () => {
    expect(resultKeyAction(key('Delete'), context({ editable: false }))).toBe('deleteLocked')
  })

  it('ignores Delete without deletable documents or with modifiers', () => {
    expect(resultKeyAction(key('Delete'), context({ deletable: 0 }))).toBeNull()
    expect(resultKeyAction(key('Delete', { ctrlKey: true }), context())).toBeNull()
    expect(resultKeyAction(key('Delete', { altKey: true }), context())).toBeNull()
  })

  it('adds with Ctrl+N (or Cmd+N) only when unlocked', () => {
    expect(resultKeyAction(key('n', { ctrlKey: true }), context())).toBe('add')
    expect(resultKeyAction(key('N', { metaKey: true }), context())).toBe('add')
    expect(resultKeyAction(key('n', { ctrlKey: true }), context({ editable: false }))).toBeNull()
  })

  it('opens the selected document with Enter, not when a button has the focus', () => {
    expect(resultKeyAction(key('Enter'), context({ editable: false }))).toBe('open')
    expect(resultKeyAction(key('Enter'), context({ fromButton: true }))).toBeNull()
    expect(resultKeyAction(key('Enter'), context({ oneSelected: false }))).toBeNull()
  })
})
