import { describe, expect, it } from 'vitest'
import { revealStep, revealTargetOfTab, type RevealTarget } from './reveal'
import { buildTree, flattenTree, loadKeys, type LoadState, type TreeData } from './tree-model'

const coll = { connectionId: 'c1', database: 'shop', collection: 'orders' }
const id = (...path: string[]): string => JSON.stringify(path)

function full(): TreeData {
  return {
    databases: { [loadKeys.databases('c1')]: [{ name: 'admin' }, { name: 'shop' }] },
    contents: {
      [loadKeys.contents('c1', 'shop')]: {
        collections: [
          { name: 'customers', type: 'collection' },
          { name: 'orders', type: 'collection' }
        ],
        gridFsBuckets: ['fs'],
        system: [{ name: 'system.views', type: 'collection' }]
      }
    },
    indexes: {}
  }
}

const empty = (): TreeData => ({ databases: {}, contents: {}, indexes: {} })

/**
 * Applies the steps the way the tree does, with the data loaded, and returns the rows
 * shown and the selection: the selected node must be a visible row of the real tree.
 */
function reveal(target: RevealTarget, data: TreeData): { selected: string | null; shown: boolean } {
  const expanded: Record<string, boolean> = {}
  for (let i = 0; i < 10; i++) {
    const step = revealStep(target, data, {}, true)
    const collapsed = step.expand.filter((e) => !expanded[e])
    for (const e of collapsed) expanded[e] = true
    if (collapsed.length > 0 || step.select === null) continue
    const roots = buildTree([{ connectionId: 'c1', name: 'Local', connected: true }], data)
    const { rows } = flattenTree(roots, { expanded, loads: {}, filter: '' })
    const shown = rows.some((r) => r.type === 'node' && r.node.id === step.select)
    return { selected: step.select, shown }
  }
  throw new Error('reveal did not settle')
}

describe('revealTargetOfTab', () => {
  const base = { id: 't1', readOnly: false }

  it('maps collection tabs to their collection', () => {
    for (const kind of ['query', 'indexes', 'aggregation', 'collectionStats', 'schema'] as const) {
      expect(revealTargetOfTab({ ...base, ...coll, kind })).toEqual({
        kind: 'collection',
        ...coll
      })
    }
  })

  it('maps database, bucket and connection tabs', () => {
    const db = { connectionId: 'c1', database: 'shop' }
    expect(revealTargetOfTab({ ...base, ...db, kind: 'shell' })).toEqual({
      kind: 'database',
      ...db
    })
    expect(revealTargetOfTab({ ...base, ...db, kind: 'gridfs', bucket: 'fs' })).toEqual({
      kind: 'bucket',
      ...db,
      bucket: 'fs'
    })
    expect(
      revealTargetOfTab({
        ...base,
        connectionId: 'c1',
        database: 'admin',
        kind: 'serverStatus'
      })
    ).toEqual({ kind: 'serverStatus', connectionId: 'c1' })
    expect(revealTargetOfTab({ ...base, connectionId: 'c1', database: '', kind: 'users' })).toEqual(
      { kind: 'users', connectionId: 'c1' }
    )
    expect(revealTargetOfTab({ ...base, ...db, kind: 'users' })).toEqual({
      kind: 'database',
      ...db
    })
  })
})

describe('revealStep', () => {
  it('waits for the databases, then for the contents, expanding as it goes', () => {
    const target: RevealTarget = { kind: 'collection', ...coll }
    expect(revealStep(target, empty(), {}, true)).toEqual({
      expand: [id('conn', 'c1')],
      select: null,
      final: false
    })
    const dbsOnly = { ...full(), contents: {} }
    expect(revealStep(target, dbsOnly, {}, true)).toEqual({
      expand: [id('conn', 'c1'), id('db', 'c1', 'shop')],
      select: null,
      final: false
    })
  })

  it('selects a visible row of the real tree for every kind of node', () => {
    const cases: [RevealTarget, string][] = [
      [{ kind: 'collection', ...coll }, id('coll', 'c1', 'shop', 'orders')],
      [
        { kind: 'collection', connectionId: 'c1', database: 'shop', collection: 'system.views' },
        id('coll', 'c1', 'shop', 'system.views')
      ],
      [
        { kind: 'collection', connectionId: 'c1', database: 'shop', collection: 'fs.files' },
        id('bucket', 'c1', 'shop', 'fs')
      ],
      [
        { kind: 'bucket', connectionId: 'c1', database: 'shop', bucket: 'fs' },
        id('bucket', 'c1', 'shop', 'fs')
      ],
      [{ kind: 'database', connectionId: 'c1', database: 'shop' }, id('db', 'c1', 'shop')],
      [{ kind: 'serverStatus', connectionId: 'c1' }, id('status', 'c1')],
      [{ kind: 'users', connectionId: 'c1' }, id('users', 'c1')]
    ]
    for (const [target, expected] of cases) {
      expect(reveal(target, full())).toEqual({ selected: expected, shown: true })
    }
  })

  it('falls back to the closest ancestor when a node is gone', () => {
    expect(
      reveal(
        { kind: 'collection', connectionId: 'c1', database: 'shop', collection: 'gone' },
        full()
      )
    ).toEqual({ selected: id('db', 'c1', 'shop'), shown: true })
    expect(reveal({ kind: 'database', connectionId: 'c1', database: 'gone' }, full())).toEqual({
      selected: id('conn', 'c1'),
      shown: true
    })
  })

  it('stops at the connection or database when their data failed to load', () => {
    const error: LoadState = { state: 'error', code: 'x', message: 'x' }
    const target: RevealTarget = { kind: 'collection', ...coll }
    expect(revealStep(target, empty(), { [loadKeys.databases('c1')]: error }, true)).toEqual({
      expand: [],
      select: id('conn', 'c1'),
      final: true
    })
    const dbsOnly = { ...full(), contents: {} }
    expect(revealStep(target, dbsOnly, { [loadKeys.contents('c1', 'shop')]: error }, true)).toEqual(
      { expand: [id('conn', 'c1')], select: id('db', 'c1', 'shop'), final: true }
    )
  })

  it('selects only the connection when it is not connected', () => {
    expect(revealStep({ kind: 'collection', ...coll }, full(), {}, false)).toEqual({
      expand: [],
      select: id('conn', 'c1'),
      final: true
    })
  })
})
