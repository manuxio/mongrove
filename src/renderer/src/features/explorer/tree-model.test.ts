import { describe, expect, it } from 'vitest'
import type { IndexInfo } from '@shared/types/explorer'
import {
  buildTree,
  flattenTree,
  keyInScope,
  loadKeys,
  refreshScope,
  type TreeData,
  type TreeNode,
  type TreeRow
} from './tree-model'

const ref = { connectionId: 'c1', database: 'shop', collection: 'orders' }

function data(): TreeData {
  return {
    databases: { [loadKeys.databases('c1')]: [{ name: 'admin' }, { name: 'shop' }] },
    contents: {
      [loadKeys.contents('c1', 'shop')]: {
        collections: [
          { name: 'customers', type: 'collection' },
          { name: 'orders', type: 'collection' },
          { name: 'orderView', type: 'view', viewOn: 'orders' }
        ],
        gridFsBuckets: ['fs'],
        system: []
      }
    },
    indexes: {
      [loadKeys.indexes(ref)]: [
        { name: '_id_', unique: false, sparse: false, hidden: false } as unknown as IndexInfo
      ]
    }
  }
}

const tree = (): TreeNode[] =>
  buildTree(
    [
      { connectionId: 'c1', name: 'Local', connected: true },
      { connectionId: 'c2', name: 'Remote', connected: true }
    ],
    data()
  )

function idOf(rows: TreeRow[], name: string): string {
  const row = rows.find((r) => r.type === 'node' && r.node.name === name)
  if (!row || row.type !== 'node') throw new Error(`no row ${name}`)
  return row.node.id
}

const labels = (rows: TreeRow[]): string[] =>
  rows.map((r) =>
    r.type === 'status'
      ? `${'  '.repeat(r.depth)}<${r.load.state}>`
      : `${'  '.repeat(r.depth)}${r.node.kind === 'group' ? `[${r.node.group}]` : r.node.kind === 'indexes' ? '[indexes]' : r.node.kind === 'history' ? '[history]' : r.node.kind === 'users' ? '[users]' : r.node.name}${r.expanded ? ' -' : r.expandable ? ' +' : ''}`
  )

describe('flattenTree', () => {
  it('shows only roots when nothing is expanded', () => {
    const { rows, pending } = flattenTree(tree(), { expanded: {}, loads: {}, filter: '' })
    expect(labels(rows)).toEqual(['Local +', 'Remote +'])
    expect(pending).toEqual([])
  })

  it('requests lazy data and shows a loading row for expanded unloaded nodes', () => {
    const roots = tree()
    const remote = roots[1]!.id
    const { rows, pending } = flattenTree(roots, {
      expanded: { [remote]: true },
      loads: {},
      filter: ''
    })
    expect(labels(rows)).toEqual(['Local +', 'Remote -', '  <loading>'])
    expect(pending).toEqual([loadKeys.databases('c2')])
  })

  it('does not request again what is loading or failed, and shows the error', () => {
    const roots = tree()
    const { rows, pending } = flattenTree(roots, {
      expanded: { [roots[1]!.id]: true },
      loads: { [loadKeys.databases('c2')]: { state: 'error', code: 'x', message: 'boom' } },
      filter: ''
    })
    expect(pending).toEqual([])
    expect(rows.at(-1)).toMatchObject({ type: 'status', load: { state: 'error' } })
  })

  it('expands the whole hierarchy with counts, views without indexes', () => {
    const roots = tree()
    const all = (nodes: TreeNode[]): Record<string, boolean> =>
      Object.fromEntries(
        nodes.flatMap((n) => [[n.id, true] as const, ...Object.entries(all(n.children ?? []))])
      )
    const { rows, pending } = flattenTree(roots, { expanded: all(roots), loads: {}, filter: '' })
    expect(labels(rows)).toEqual([
      'Local -',
      // The Server status node (no name) comes first under a connection, then Users and roles.
      '  ',
      '  [users]',
      '  admin -',
      '    <loading>',
      '  shop -',
      '    [collections] -',
      '      customers -',
      '        [indexes] -',
      '          <loading>',
      '        [history]',
      '      orders -',
      '        [indexes] -',
      '          _id_',
      '        [history]',
      '      orderView -',
      '        [history]',
      '    [gridfs] -',
      '      fs',
      '    [system]',
      'Remote -',
      '  <loading>'
    ])
    expect(pending.sort()).toEqual(
      [
        loadKeys.contents('c1', 'admin'),
        loadKeys.indexes({ ...ref, collection: 'customers' }),
        loadKeys.databases('c2')
      ].sort()
    )
  })

  it('filters loaded nodes by name, keeping and expanding ancestors', () => {
    const { rows } = flattenTree(tree(), { expanded: {}, loads: {}, filter: 'ORD' })
    expect(labels(rows)).toEqual([
      'Local -',
      '  shop -',
      '    [collections] -',
      '      orders +',
      '      orderView +'
    ])
  })

  it('keeps the normal expansion below a match', () => {
    const roots = tree()
    const first = flattenTree(roots, { expanded: {}, loads: {}, filter: 'orders' })
    const ordersId = idOf(first.rows, 'orders')
    const { rows } = flattenTree(roots, {
      expanded: { [ordersId]: true },
      loads: {},
      filter: 'orders'
    })
    expect(labels(rows).slice(3)).toEqual([
      '      orders -',
      '        [indexes] +',
      '        [history]'
    ])
  })

  it('shows nothing when no loaded node matches', () => {
    expect(flattenTree(tree(), { expanded: {}, loads: {}, filter: 'zzz' }).rows).toEqual([])
  })

  it('does not load disconnected connections', () => {
    const roots = buildTree([{ connectionId: 'c1', name: 'Local', connected: false }], data())
    const { rows, pending } = flattenTree(roots, {
      expanded: { [roots[0]!.id]: true },
      loads: {},
      filter: ''
    })
    expect(labels(rows)).toEqual(['Local'])
    expect(pending).toEqual([])
  })
})

describe('refresh scope', () => {
  it('covers a node and everything below it, and nothing else', () => {
    const roots = tree()
    const all = flattenTree(roots, { expanded: {}, loads: {}, filter: 'orders' }).rows
    const orders = all.find((r) => r.type === 'node' && r.node.name === 'orders')
    if (orders?.type !== 'node') throw new Error('missing')
    const shop = all.find((r) => r.type === 'node' && r.node.name === 'shop')
    if (shop?.type !== 'node') throw new Error('missing')

    const keys = [
      loadKeys.databases('c1'),
      loadKeys.contents('c1', 'shop'),
      loadKeys.indexes(ref),
      loadKeys.indexes({ ...ref, database: 'shop2' }),
      loadKeys.databases('c2')
    ]
    const covered = (node: TreeNode): string[] =>
      keys.filter((k) => keyInScope(k, refreshScope(node)))

    expect(covered(roots[0]!)).toEqual(keys.slice(0, 4))
    expect(covered(shop.node)).toEqual([keys[1], keys[2]])
    expect(covered(orders.node)).toEqual([keys[2]])
  })
})

describe('server status node', () => {
  it('comes first under a connection once its databases are loaded', () => {
    const [local, remote] = tree()
    expect(local?.children?.[0]).toMatchObject({ kind: 'serverStatus', connectionId: 'c1' })
    expect(local?.children?.[1]).toMatchObject({ kind: 'users', connectionId: 'c1' })
    expect(local?.children?.[2]?.kind).toBe('database')
    // Not loaded yet: no children at all (the loading row shows instead).
    expect(remote?.children).toBeNull()
    expect(refreshScope(local!.children![0]!)).toEqual(['c1'])
  })
})
