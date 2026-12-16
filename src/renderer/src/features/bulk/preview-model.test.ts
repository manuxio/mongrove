import { Double, Int32 } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  computedWarnings,
  diffLines,
  documentLines,
  previewSummary,
  toPreviewSamples,
  type PreviewSample
} from './preview-model'

const sample = (
  before: Record<string, unknown>,
  after: Record<string, unknown> | null,
  error: PreviewSample['error'] = null
): PreviewSample => ({ before, after, error })

describe('diffLines', () => {
  const before = { _id: 1, name: 'a', qty: new Int32(2), tags: ['x'], old: true }
  const after = { _id: 1, name: 'b', qty: new Double(2.5), tags: ['x'], added: 1 }

  it('lists only the changes by default, in document order', () => {
    expect(diffLines(before, after, false).map((line) => [line.path, line.kind])).toEqual([
      ['name', 'changed'],
      ['qty', 'type'],
      ['old', 'removed'],
      ['added', 'added']
    ])
  })

  it('marks type changes with both types', () => {
    const qty = diffLines(before, after, false).find((line) => line.path === 'qty')
    expect(qty).toMatchObject({ beforeType: 'int32', afterType: 'double' })
  })

  it('lists the unchanged fields too with showAll', () => {
    const lines = diffLines(before, after, true)
    expect(lines.map((line) => line.path)).toEqual(['_id', 'name', 'qty', 'tags', 'old', 'added'])
    expect(lines.find((line) => line.path === 'tags')?.kind).toBe('unchanged')
  })

  it('shows nested changes by path', () => {
    const lines = diffLines({ a: { b: 1, c: 2 } }, { a: { b: 3, c: 2 } }, false)
    expect(lines.map((line) => [line.path, line.kind])).toEqual([['a.b', 'changed']])
  })

  it('is empty for an unchanged document', () => {
    expect(diffLines({ a: 1 }, { a: 1 }, false)).toEqual([])
  })
})

describe('documentLines', () => {
  it('lists every top-level field as removed', () => {
    expect(documentLines({ _id: 1, a: 'x' }).map((line) => [line.path, line.kind])).toEqual([
      ['_id', 'removed'],
      ['a', 'removed']
    ])
  })
})

describe('computedWarnings', () => {
  it('counts computed fields that become null or are missing', () => {
    const samples = [
      sample({ total: 1 }, { total: null }),
      sample({ total: null }, { total: null }),
      sample({ total: 1 }, {}),
      sample({ total: 1 }, { total: 4 }),
      sample({ total: 1 }, null)
    ]
    expect(computedWarnings(samples, ['total'])).toEqual([
      { path: 'total', kind: 'null', count: 1 },
      { path: 'total', kind: 'missing', count: 1 }
    ])
  })

  it('follows dotted paths', () => {
    expect(computedWarnings([sample({ a: { b: 1 } }, { a: {} })], ['a.b'])).toEqual([
      { path: 'a.b', kind: 'missing', count: 1 }
    ])
  })
})

describe('previewSummary', () => {
  it('counts changed samples, touched fields and problems', () => {
    const samples = [
      sample({ a: 1, b: 1 }, { a: 2, b: 1 }),
      sample({ a: 1, b: 1 }, { a: 1, b: 1 }),
      sample({ a: 1, c: 1 }, { a: 1, c: 2 }),
      sample({ a: 1 }, null, { index: 3, code: 'errors:query.server', message: 'boom' })
    ]
    expect(previewSummary(samples, [{ path: 'x', kind: 'null', count: 1 }])).toEqual({
      changed: 2,
      previewed: 4,
      fields: ['a', 'c'],
      problems: 2
    })
  })
})

describe('toPreviewSamples', () => {
  it('pairs the samples with their errors', () => {
    const error = { index: 1, code: 'errors:query.server', message: 'boom' }
    expect(
      toPreviewSamples(
        [
          { before: { a: 1 }, after: { a: 2 } },
          { before: { a: 1 }, after: null }
        ],
        [error]
      )
    ).toEqual([sample({ a: 1 }, { a: 2 }), sample({ a: 1 }, null, error)])
  })
})
