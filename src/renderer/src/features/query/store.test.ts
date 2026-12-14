import { beforeEach, describe, expect, it } from 'vitest'
import { getQueryTab, updateQueryTab, useQueryStore } from './store'

describe('query store', () => {
  beforeEach(() => useQueryStore.setState({ tabs: {} }))

  it('keeps one state per tab', () => {
    updateQueryTab('t1', (s) => ({ ...s, fields: { ...s.fields, filter: '{ a: 1 }' } }))
    updateQueryTab('t2', (s) => ({ ...s, viewMode: 'table' }))
    expect(getQueryTab('t1').fields.filter).toBe('{ a: 1 }')
    expect(getQueryTab('t1').viewMode).toBe('tree')
    expect(getQueryTab('t2').viewMode).toBe('table')
    expect(getQueryTab('t2').fields.filter).toBe('')
  })

  it('returns a default state for unknown tabs without storing it', () => {
    expect(getQueryTab('nope').pageSize).toBe(50)
    expect(useQueryStore.getState().tabs).toEqual({})
  })

  it('does not notify when a reducer changes nothing', () => {
    updateQueryTab('t1', (s) => ({ ...s, pageSize: 100 }))
    const before = useQueryStore.getState().tabs
    updateQueryTab('t1', (s) => s)
    expect(useQueryStore.getState().tabs).toBe(before)
  })

  it('removes the state of a closed tab', () => {
    updateQueryTab('t1', (s) => ({ ...s, pageSize: 100 }))
    useQueryStore.getState().removeTab('t1')
    expect(useQueryStore.getState().tabs).toEqual({})
  })
})
