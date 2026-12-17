import { ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { PATH_SEPARATOR } from '../results/tree-model'
import { indexMap, remapSelection, remapTree } from './keep-view'

const a = { _id: new ObjectId('64b000000000000000000001'), n: 1 }
const b = { _id: new ObjectId('64b000000000000000000002'), n: 2 }
const c = { _id: new ObjectId('64b000000000000000000003'), n: 3 }
const fresh = { _id: new ObjectId('64b000000000000000000009'), n: 9 }

describe('keep view on auto-refresh', () => {
  it('maps documents to their new position by _id', () => {
    // A new document on top (sort { _id: -1 }), `c` gone.
    const map = indexMap([a, b, c], [fresh, { ...a, n: 10 }, b])
    expect([...map]).toEqual([
      [0, 1],
      [1, 2]
    ])
  })

  it('maps documents without _id by position', () => {
    const map = indexMap([{ x: 1 }, { x: 2 }], [{ x: 5 }])
    expect([...map]).toEqual([[0, 0]])
  })

  it('moves expanded tree nodes and the selected row with their document', () => {
    const map = indexMap([a, b, c], [fresh, a, b])
    const tree = remapTree(
      {
        expanded: new Set(['0', `0${PATH_SEPARATOR}sub`, '2']),
        selectedId: `1${PATH_SEPARATOR}n`
      },
      map
    )
    expect([...tree.expanded]).toEqual(['1', `1${PATH_SEPARATOR}sub`])
    expect(tree.selectedId).toBe(`2${PATH_SEPARATOR}n`)
  })

  it('keeps the selection of documents still there', () => {
    const map = indexMap([a, b, c], [fresh, a, b])
    expect(remapSelection({ selected: new Set([0, 2]), anchor: 2 }, map)).toEqual({
      selected: new Set([1]),
      anchor: null
    })
    expect(remapSelection({ selected: new Set([1]), anchor: 1 }, map)).toEqual({
      selected: new Set([2]),
      anchor: 2
    })
  })
})
