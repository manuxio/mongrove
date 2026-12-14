import { describe, expect, it } from 'vitest'
import { documentRange, effectiveWindow, lastPage } from './pagination'

describe('effectiveWindow', () => {
  it('pages through an unlimited query', () => {
    expect(effectiveWindow({ skip: 0, limit: 0 }, 0, 50)).toEqual({
      skip: 0,
      limit: 50,
      endsAtUserLimit: false
    })
    expect(effectiveWindow({ skip: 5, limit: 0 }, 2, 50)).toEqual({
      skip: 105,
      limit: 50,
      endsAtUserLimit: false
    })
  })

  it('stops at the user limit', () => {
    expect(effectiveWindow({ skip: 0, limit: 120 }, 0, 50)).toEqual({
      skip: 0,
      limit: 50,
      endsAtUserLimit: false
    })
    expect(effectiveWindow({ skip: 10, limit: 120 }, 2, 50)).toEqual({
      skip: 110,
      limit: 20,
      endsAtUserLimit: true
    })
    expect(effectiveWindow({ skip: 0, limit: 100 }, 1, 50)).toEqual({
      skip: 50,
      limit: 50,
      endsAtUserLimit: true
    })
    expect(effectiveWindow({ skip: 0, limit: 100 }, 2, 50)).toBeNull()
  })
})

describe('lastPage', () => {
  it('computes the last 0-based page index', () => {
    expect(lastPage(0, 50)).toBe(0)
    expect(lastPage(1, 50)).toBe(0)
    expect(lastPage(50, 50)).toBe(0)
    expect(lastPage(51, 50)).toBe(1)
    expect(lastPage(1000, 10)).toBe(99)
  })
})

describe('documentRange', () => {
  it('gives the 1-based "Documents X to Y" numbers', () => {
    expect(documentRange(0, 50, 50)).toEqual({ first: 1, last: 50 })
    expect(documentRange(2, 50, 7)).toEqual({ first: 101, last: 107 })
    expect(documentRange(3, 50, 0)).toBeNull()
  })
})
