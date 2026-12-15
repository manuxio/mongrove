import { Binary, DBRef, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { diffDocuments } from '@shared/documents/diff'
import {
  MAX_DOCUMENT_BYTES,
  addField,
  addTarget,
  bsonSize,
  canSave,
  changeStatuses,
  dropPrefix,
  flattenRows,
  idChanged,
  keyProblem,
  movePrefix,
  pathFromId,
  pathId,
  rowStatus,
  summarize,
  uniqueKey
} from './editor-model'

const id = new ObjectId('6ad1f7c68521dcc8bb4ad981')

function doc(): Record<string, unknown> {
  return {
    _id: id,
    callId: 'c-1',
    customerId: new Int32(20117),
    caller: { number: '+39', country: 'IT' },
    legs: [{ d: new Int32(1) }, 'x'],
    ref: new DBRef('c', id)
  }
}

describe('pathId', () => {
  it('round-trips paths, including dots and quotes in keys', () => {
    const path = ['a.b', 'c"d', '0']
    expect(pathFromId(pathId(path))).toEqual(path)
    expect(pathId(['a.b'])).not.toBe(pathId(['a', 'b']))
  })
})

describe('flattenRows', () => {
  it('lists top-level fields with their types', () => {
    const rows = flattenRows(doc(), new Set())
    expect(rows.map((r) => [r.key, r.type, r.depth, r.container])).toEqual([
      ['_id', 'objectId', 0, false],
      ['callId', 'string', 0, false],
      ['customerId', 'int32', 0, false],
      ['caller', 'object', 0, true],
      ['legs', 'array', 0, true],
      ['ref', null, 0, false]
    ])
    expect(rows.find((r) => r.key === 'legs')?.childCount).toBe(2)
  })

  it('shows the children of expanded containers, arrays by index', () => {
    const rows = flattenRows(doc(), new Set([pathId(['legs']), pathId(['legs', '0'])]))
    expect(rows.map((r) => r.path.join('.'))).toEqual([
      '_id',
      'callId',
      'customerId',
      'caller',
      'legs',
      'legs.0',
      'legs.0.d',
      'legs.1',
      'ref'
    ])
    const element = rows.find((r) => r.path.join('.') === 'legs.1')
    expect(element).toMatchObject({ inArray: true, depth: 1, key: '1' })
    expect(rows.find((r) => r.key === 'legs')?.expanded).toBe(true)
  })

  it('ignores expanded ids of scalars', () => {
    expect(flattenRows(doc(), new Set([pathId(['callId'])]))).toHaveLength(6)
  })
})

describe('change markers', () => {
  it('marks new and changed rows, and the children of new containers', () => {
    const edited = {
      ...doc(),
      customerId: Long.fromInt(20117),
      extra: { a: 'x' }
    }
    const statuses = changeStatuses(diffDocuments(doc(), edited))
    expect(rowStatus(['customerId'], statuses)).toBe('changed')
    expect(rowStatus(['extra'], statuses)).toBe('new')
    expect(rowStatus(['extra', 'a'], statuses)).toBe('new')
    expect(rowStatus(['callId'], statuses)).toBeNull()
  })

  it('marks renamed rows as changed', () => {
    const { callId, ...rest } = doc()
    const edited = { _id: rest._id, callRef: callId, ...rest }
    const statuses = changeStatuses(diffDocuments(doc(), edited))
    expect(rowStatus(['callRef'], statuses)).toBe('changed')
  })
})

describe('adding fields', () => {
  it('generates unique keys', () => {
    expect(uniqueKey({}, 'newField')).toBe('newField')
    expect(uniqueKey({ newField: 1, newField2: 1 }, 'newField')).toBe('newField3')
  })

  it('adds at the end of the document by default', () => {
    expect(addTarget(doc(), null, new Set())).toEqual([])
    expect(addTarget(doc(), ['callId'], new Set())).toEqual([])
    const { document, path } = addField(doc(), [], 'newField')
    expect(path).toEqual(['newField'])
    expect(Object.keys(document).at(-1)).toBe('newField')
    expect(document.newField).toBe('')
  })

  it('adds inside the selected expanded sub-document or array', () => {
    const expanded = new Set([pathId(['caller']), pathId(['legs'])])
    expect(addTarget(doc(), ['caller'], expanded)).toEqual(['caller'])
    expect(addTarget(doc(), ['caller'], new Set())).toEqual([])
    const inObject = addField(doc(), ['caller'], 'number')
    expect(inObject.path).toEqual(['caller', 'number2'])
    const inArray = addField(doc(), ['legs'], 'ignored')
    expect(inArray.path).toEqual(['legs', '2'])
    expect((inArray.document.legs as unknown[])[2]).toBe('')
  })
})

describe('keyProblem', () => {
  it('refuses empty and duplicate keys', () => {
    expect(keyProblem(doc(), ['callId'], '')).toEqual({ code: 'documentEditor:key.empty' })
    expect(keyProblem(doc(), ['callId'], 'customerId')).toEqual({
      code: 'documentEditor:key.duplicate',
      values: { key: 'customerId' }
    })
    expect(keyProblem(doc(), ['caller', 'number'], 'country')).not.toBeNull()
  })
  it('accepts the same key and new keys', () => {
    expect(keyProblem(doc(), ['callId'], 'callId')).toBeNull()
    expect(keyProblem(doc(), ['callId'], 'callRef')).toBeNull()
    expect(keyProblem(doc(), ['caller', 'number'], 'callId')).toBeNull()
  })
})

describe('prefix helpers', () => {
  it('moves expanded ids after a rename', () => {
    const ids = new Set([pathId(['caller']), pathId(['caller', 'x']), pathId(['legs'])])
    expect([...movePrefix(ids, ['caller'], ['who'])].sort()).toEqual(
      [pathId(['who']), pathId(['who', 'x']), pathId(['legs'])].sort()
    )
  })
  it('drops entries under a path', () => {
    const map = new Map([
      [pathId(['caller']), 'a'],
      [pathId(['caller', 'x']), 'b'],
      [pathId(['callerId']), 'c']
    ])
    expect([...dropPrefix(map, ['caller']).values()]).toEqual(['c'])
  })
})

describe('summarize', () => {
  it('counts changes and finds the first type change', () => {
    const edited = { ...doc(), callId: 'c-2', customerId: Long.fromInt(20117) }
    const summary = summarize(diffDocuments(doc(), edited))
    expect(summary.count).toBe(2)
    expect(summary.typeChange).toMatchObject({
      path: ['customerId'],
      beforeType: 'int32',
      afterType: 'int64'
    })
    expect(summarize([])).toEqual({ count: 0, typeChange: null })
  })
})

describe('bsonSize', () => {
  it('measures documents', () => {
    expect(bsonSize({})).toBe(5)
    const big = { b: new Binary(new Uint8Array(MAX_DOCUMENT_BYTES), 0) }
    expect(bsonSize(big)).toBeGreaterThan(MAX_DOCUMENT_BYTES)
  })
})

describe('idChanged', () => {
  it('detects a changed or removed _id', () => {
    expect(idChanged(doc(), doc())).toBe(false)
    expect(idChanged(doc(), { ...doc(), _id: new ObjectId() })).toBe(true)
    const { _id, ...rest } = doc()
    expect(idChanged(doc(), rest)).toBe(true)
    expect(idChanged({}, {})).toBe(false)
    expect(
      idChanged(doc(), {
        ...doc(),
        _id: new ObjectId(_id instanceof ObjectId ? _id.toHexString() : '')
      })
    ).toBe(false)
  })
})

describe('canSave', () => {
  const base = { mode: 'edit' as const, changeCount: 1, problemCount: 0, busy: false }
  it('needs changes, no problems, not busy, and not view mode', () => {
    expect(canSave(base)).toBe(true)
    expect(canSave({ ...base, changeCount: 0 })).toBe(false)
    expect(canSave({ ...base, problemCount: 1 })).toBe(false)
    expect(canSave({ ...base, busy: true })).toBe(false)
    expect(canSave({ ...base, mode: 'view' })).toBe(false)
    expect(canSave({ ...base, mode: 'add' })).toBe(true)
  })
})
