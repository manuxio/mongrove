import { Code, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  inlineEditable,
  isEditNavigation,
  sameRootLabels,
  tableFieldTarget,
  tableRowTarget,
  treeKeyTarget,
  treeValueTarget
} from './edit-navigation'
import { childRowId, documentRoots, flattenTree, rootRowId, type TreeRow } from './tree-model'

const canEdit = inlineEditable

const first = {
  _id: new ObjectId('6ad1f7c68521dcc8bb4ad981'),
  name: 'a',
  caller: { number: '+39', country: 'IT' },
  tags: ['x', 'y'],
  odd: new Code('f()', { scoped: 1 }),
  last: 5
}
const second = { _id: 'second', name: 'b', count: 1 }
const roots = documentRoots([first, second], 1)

const r0 = rootRowId(0)
const r1 = rootRowId(1)
const id = (parent: string, ...keys: string[]): string =>
  keys.reduce((current, key) => childRowId(current, key), parent)

/** Both documents expanded, `caller` expanded, `tags` collapsed. */
const rows = flattenTree(roots, new Set([r0, r1, id(r0, 'caller')]))
const row = (rowId: string): TreeRow => {
  const found = rows.find((candidate) => candidate.id === rowId)
  if (!found) throw new Error(rowId)
  return found
}

describe('isEditNavigation', () => {
  it('recognises the navigation endings only', () => {
    expect(['next', 'previous', 'down', 'up'].every(isEditNavigation)).toBe(true)
    expect(isEditNavigation('key')).toBe(false)
    expect(isEditNavigation('outside')).toBe(false)
  })
})

describe('treeValueTarget', () => {
  it('Tab enters an expanded container and skips collapsed ones and read-only types', () => {
    expect(treeValueTarget(rows, id(r0, 'name'), 'next', canEdit)).toBe(id(r0, 'caller', 'number'))
    expect(treeValueTarget(rows, id(r0, 'caller', 'country'), 'next', canEdit)).toBe(id(r0, 'last'))
  })

  it('Tab stops at the end of the document', () => {
    expect(treeValueTarget(rows, id(r0, 'last'), 'next', canEdit)).toBeNull()
  })

  it('Shift+Tab goes back and never reaches _id', () => {
    expect(treeValueTarget(rows, id(r0, 'last'), 'previous', canEdit)).toBe(
      id(r0, 'caller', 'country')
    )
    expect(treeValueTarget(rows, id(r0, 'name'), 'previous', canEdit)).toBeNull()
  })

  it('↓ / ↑ cross documents, still skipping _id', () => {
    expect(treeValueTarget(rows, id(r0, 'last'), 'down', canEdit)).toBe(id(r1, 'name'))
    expect(treeValueTarget(rows, id(r1, 'name'), 'up', canEdit)).toBe(id(r0, 'last'))
    expect(treeValueTarget(rows, id(r1, 'count'), 'down', canEdit)).toBeNull()
  })

  it('returns null for an unknown row', () => {
    expect(treeValueTarget(rows, 'missing', 'next', canEdit)).toBeNull()
  })
})

describe('treeKeyTarget', () => {
  it('Tab edits the value of the same row, under its new name', () => {
    expect(treeKeyTarget(rows, row(id(r0, 'name')), null, 'next', canEdit)).toEqual({
      id: id(r0, 'name'),
      mode: 'value'
    })
    expect(treeKeyTarget(rows, row(id(r0, 'name')), 'title', 'next', canEdit)).toEqual({
      id: id(r0, 'title'),
      mode: 'value'
    })
  })

  it('Tab on a renamed container skips its children (their ids change)', () => {
    expect(treeKeyTarget(rows, row(id(r0, 'caller')), null, 'next', canEdit)).toEqual({
      id: id(r0, 'caller', 'number'),
      mode: 'value'
    })
    expect(treeKeyTarget(rows, row(id(r0, 'caller')), 'phone', 'next', canEdit)).toEqual({
      id: id(r0, 'last'),
      mode: 'value'
    })
  })

  it('Shift+Tab edits the previous value', () => {
    expect(treeKeyTarget(rows, row(id(r0, 'caller')), null, 'previous', canEdit)).toEqual({
      id: id(r0, 'name'),
      mode: 'value'
    })
  })

  it('↓ / ↑ go to the next / previous key that can be renamed', () => {
    expect(treeKeyTarget(rows, row(id(r0, 'last')), null, 'down', canEdit)).toEqual({
      id: id(r1, 'name'),
      mode: 'key'
    })
    expect(treeKeyTarget(rows, row(id(r0, 'name')), null, 'up', canEdit)).toBeNull()
    expect(treeKeyTarget(rows, row(id(r0, 'caller')), null, 'down', canEdit)).toEqual({
      id: id(r0, 'caller', 'number'),
      mode: 'key'
    })
    expect(treeKeyTarget(rows, row(id(r0, 'caller')), 'phone', 'down', canEdit)).toEqual({
      id: id(r0, 'tags'),
      mode: 'key'
    })
  })

  it('↓ skips array elements', () => {
    const open = flattenTree(roots, new Set([r0, id(r0, 'tags')]))
    const tags = open.find((candidate) => candidate.id === id(r0, 'tags'))
    if (!tags) throw new Error('tags')
    expect(treeKeyTarget(open, tags, null, 'down', canEdit)).toEqual({
      id: id(r0, 'odd'),
      mode: 'key'
    })
  })
})

describe('tableFieldTarget', () => {
  const columns = ['_id', 'name', 'caller', 'tags', 'odd', 'last', 'count']

  it('Tab moves right over containers, read-only types and missing fields', () => {
    expect(tableFieldTarget(first, columns, 'name', true, canEdit)).toBe('last')
    expect(tableFieldTarget(first, columns, 'last', true, canEdit)).toBeNull()
    expect(tableFieldTarget(second, columns, 'name', true, canEdit)).toBe('count')
  })

  it('Shift+Tab moves left and never reaches _id', () => {
    expect(tableFieldTarget(first, columns, 'last', false, canEdit)).toBe('name')
    expect(tableFieldTarget(first, columns, 'name', false, canEdit)).toBeNull()
  })

  it('returns null for an unknown column', () => {
    expect(tableFieldTarget(first, columns, 'missing', true, canEdit)).toBeNull()
  })
})

describe('tableRowTarget', () => {
  const documents = [{ a: 1 }, { b: 2 }, { a: { nested: true } }, { a: 'x' }]

  it('↓ / ↑ go to the same column of the next document that can be edited', () => {
    expect(tableRowTarget(documents, 0, 'a', true, 'value', canEdit)).toBe(3)
    expect(tableRowTarget(documents, 3, 'a', false, 'value', canEdit)).toBe(0)
    expect(tableRowTarget(documents, 3, 'a', true, 'value', canEdit)).toBeNull()
  })

  it('a rename only needs the field to exist', () => {
    expect(tableRowTarget(documents, 0, 'a', true, 'key', canEdit)).toBe(2)
  })

  it('never edits _id', () => {
    expect(tableRowTarget([{ _id: 1 }, { _id: 2 }], 0, '_id', true, 'value', canEdit)).toBeNull()
  })
})

describe('sameRootLabels', () => {
  it('compares the labels of the roots', () => {
    const again = documentRoots([{ ...first, name: 'changed' }, second], 1)
    expect(sameRootLabels(roots, again)).toBe(true)
    expect(sameRootLabels(roots, documentRoots([first, second], 21))).toBe(false)
    expect(sameRootLabels(roots, roots.slice(1))).toBe(false)
  })
})
