import { describe, expect, it } from 'vitest'
import {
  fuzzyMatch,
  highlightSegments,
  moveActive,
  parseQuery,
  rankItems,
  type PaletteItem
} from './palette-model'
import { isPaletteShortcut } from './palette-store'

describe('fuzzyMatch', () => {
  it('matches characters in order, case-insensitively, ignoring spaces', () => {
    expect(fuzzyMatch('ORD', 'orders')?.indices).toEqual([0, 1, 2])
    expect(fuzzyMatch('o d s', 'orders')).not.toBeNull()
    expect(fuzzyMatch('xyz', 'orders')).toBeNull()
    expect(fuzzyMatch('sro', 'orders')).toBeNull()
  })

  it('matches everything with an empty query', () => {
    expect(fuzzyMatch('  ', 'orders')).toEqual({ score: 0, indices: [] })
  })

  it('prefers a contiguous occurrence at a word start', () => {
    expect(fuzzyMatch('tab', 'Close the tab')?.indices).toEqual([10, 11, 12])
    expect(fuzzyMatch('item', 'lineItems')?.indices).toEqual([4, 5, 6, 7])
  })

  it('prefers word starts for scattered characters', () => {
    // r(efresh) t(he) t(ree): the word starts, not the first r and t.
    expect(fuzzyMatch('rtt', 'Refresh the tree')?.indices).toEqual([0, 8, 12])
    expect(fuzzyMatch('ui', 'userInvoices')?.indices).toEqual([0, 4])
  })

  it('still matches when a later word start would leave no room for the rest', () => {
    expect(fuzzyMatch('ab', 'xab a')?.indices).toEqual([1, 2])
  })

  it('scores prefixes and contiguous matches above scattered ones', () => {
    const prefix = fuzzyMatch('ord', 'orders')?.score ?? 0
    const inner = fuzzyMatch('ord', 'border')?.score ?? 0
    const scattered = fuzzyMatch('ord', 'oxxrxxd')?.score ?? 0
    expect(prefix).toBeGreaterThan(inner)
    expect(inner).toBeGreaterThan(scattered)
  })

  it('ranks shorter texts first among equal matches', () => {
    const short = fuzzyMatch('user', 'users')?.score ?? 0
    const long = fuzzyMatch('user', 'users_archive_2024')?.score ?? 0
    expect(short).toBeGreaterThan(long)
  })
})

describe('parseQuery', () => {
  it('reads a prefix filter', () => {
    expect(parseQuery('>theme')).toEqual({ kind: 'command', text: 'theme' })
    expect(parseQuery(' @ orders ')).toEqual({ kind: 'collection', text: 'orders' })
    expect(parseQuery('#')).toEqual({ kind: 'tab', text: '' })
    expect(parseQuery('!status')).toEqual({ kind: 'history', text: 'status' })
  })

  it('searches everything without a prefix', () => {
    expect(parseQuery('  orders ')).toEqual({ kind: null, text: 'orders' })
    expect(parseQuery('a>b')).toEqual({ kind: null, text: 'a>b' })
  })
})

const item = (kind: PaletteItem['kind'], label: string, keywords?: string): PaletteItem => ({
  id: `${kind}:${label}`,
  kind,
  label,
  keywords
})

describe('rankItems', () => {
  const items = [
    item('history', '{ status: "open" }', 'shop.orders local'),
    item('collection', 'orders', 'shop.orders local'),
    item('collection', 'users', 'shop.users local'),
    item('command', 'Open settings'),
    item('command', 'Close the tab'),
    item('tab', 'orders', 'shop.orders local')
  ]

  it('groups by kind in a fixed order and keeps the given order with an empty search', () => {
    const groups = rankItems(items, '', { limit: 10 })
    expect(groups.map((g) => g.kind)).toEqual(['command', 'tab', 'collection', 'history'])
    expect(groups[0]?.items.map((r) => r.item.label)).toEqual(['Open settings', 'Close the tab'])
  })

  it('applies the empty-search limits only without search text and prefix', () => {
    const many = Array.from({ length: 20 }, (_, i) => item('collection', `c${i}`))
    expect(
      rankItems(many, '', { limit: 15, emptyLimits: { collection: 3 } })[0]?.items
    ).toHaveLength(3)
    expect(
      rankItems(many, '@', { limit: 15, emptyLimits: { collection: 3 } })[0]?.items
    ).toHaveLength(15)
    expect(
      rankItems(many, 'c', { limit: 15, emptyLimits: { collection: 3 } })[0]?.items
    ).toHaveLength(15)
  })

  it('keeps only matches, best first, and leaves out empty groups', () => {
    const groups = rankItems(items, 'open', { limit: 10 })
    expect(groups.map((g) => g.kind)).toEqual(['command', 'history'])
    expect(groups[0]?.items[0]?.indices).toEqual([0, 1, 2, 3])
  })

  it('matches keywords too, ranked below label matches and without highlight', () => {
    const groups = rankItems(
      [item('collection', 'shopping'), item('collection', 'orders', 'shop.orders')],
      'shop',
      { limit: 10 }
    )
    expect(groups[0]?.items.map((r) => [r.item.label, r.indices.length])).toEqual([
      ['shopping', 4],
      ['orders', 0]
    ])
  })

  it('limits the list to the prefix kind', () => {
    const groups = rankItems(items, '>tab', { limit: 10 })
    expect(groups.map((g) => g.kind)).toEqual(['command'])
    expect(groups[0]?.items.map((r) => r.item.label)).toEqual(['Close the tab'])
  })
})

describe('highlightSegments', () => {
  it('splits a label into matched and unmatched runs', () => {
    expect(highlightSegments('orders', [0, 1, 4])).toEqual([
      { text: 'or', match: true },
      { text: 'de', match: false },
      { text: 'r', match: true },
      { text: 's', match: false }
    ])
    expect(highlightSegments('orders', [])).toEqual([{ text: 'orders', match: false }])
  })
})

describe('moveActive', () => {
  it('wraps around and handles empty lists', () => {
    expect(moveActive(0, 1, 3)).toBe(1)
    expect(moveActive(2, 1, 3)).toBe(0)
    expect(moveActive(0, -1, 3)).toBe(2)
    expect(moveActive(-1, -1, 3)).toBe(2)
    expect(moveActive(0, 1, 0)).toBe(-1)
  })
})

describe('isPaletteShortcut', () => {
  const key = (init: Partial<KeyboardEvent>): Parameters<typeof isPaletteShortcut>[0] => ({
    key: 'k',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...init
  })

  it('accepts Ctrl+K and Cmd+K only', () => {
    expect(isPaletteShortcut(key({ ctrlKey: true }))).toBe(true)
    expect(isPaletteShortcut(key({ metaKey: true, key: 'K' }))).toBe(true)
    expect(isPaletteShortcut(key({}))).toBe(false)
    expect(isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isPaletteShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false)
    expect(isPaletteShortcut(key({ ctrlKey: true, key: 'j' }))).toBe(false)
  })
})
