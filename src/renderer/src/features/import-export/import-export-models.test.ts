import { describe, expect, it } from 'vitest'
import { Int32, ObjectId } from 'bson'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import type { JobInfo } from '@shared/types/import-export'
import type { SampledField } from '@shared/types/schema-sample'
import { csvFieldsFromSample } from './csv-fields'
import { switchTarget } from './dialog-store'
import {
  buildExportRequest,
  buildSource,
  defaultFileName,
  initialDraft,
  isMultiFile,
  safeFileName,
  saveDialogFormat,
  stepComplete,
  toggleIn,
  withFormat,
  type ExportInit
} from './export-model'
import {
  buildImportPreviewRequest,
  buildImportRequest,
  importBlocker,
  initialImportDraft,
  parseKeys,
  withEntry,
  withPreviewEntries
} from './import-model'
import {
  applyJobChange,
  durationParts,
  outcomeTone,
  progressFraction,
  removeJob,
  sortJobs
} from './jobs-model'

function job(overrides: Partial<JobInfo> = {}): JobInfo {
  return {
    id: 'j1',
    kind: 'export',
    format: 'json',
    connectionId: 'c',
    namespaces: ['db.a'],
    namespaceCount: 1,
    sourceKind: 'namespaces',
    target: 'a.json',
    state: 'running',
    startedAt: '2026-01-01T00:00:00.000Z',
    progress: { documents: 0, bytes: 0, docsPerSecond: 0 },
    ...overrides
  }
}

describe('jobs model', () => {
  it('sorts newest first and removes jobs', () => {
    const jobs = {
      a: job({ id: 'a', startedAt: '2026-01-01T00:00:00.000Z' }),
      b: job({ id: 'b', startedAt: '2026-01-02T00:00:00.000Z' })
    }
    expect(sortJobs(jobs).map((j) => j.id)).toEqual(['b', 'a'])
    expect(Object.keys(removeJob(jobs, 'a'))).toEqual(['b'])
    expect(removeJob(jobs, 'x')).toBe(jobs)
  })

  it('detects the transition to finished once', () => {
    const running = applyJobChange({}, job())
    expect(running.justFinished).toBe(false)
    const done = applyJobChange(running.jobs, job({ state: 'done' }))
    expect(done.justFinished).toBe(true)
    expect(applyJobChange(done.jobs, job({ state: 'done' })).justFinished).toBe(false)
  })

  it('computes progress from documents, then bytes', () => {
    expect(progressFraction(job())).toBeNull()
    expect(
      progressFraction(
        job({ progress: { documents: 25, bytes: 0, totalDocuments: 100, docsPerSecond: 1 } })
      )
    ).toBe(0.25)
    expect(
      progressFraction(
        job({ progress: { documents: 3, bytes: 50, totalBytes: 200, docsPerSecond: 1 } })
      )
    ).toBe(0.25)
    expect(progressFraction(job({ state: 'done' }))).toBe(1)
  })

  it('splits durations and picks tones', () => {
    expect(durationParts(42)).toEqual({ value: 42, unit: 'second' })
    expect(durationParts(150)).toEqual({ value: 3, unit: 'minute' })
    expect(durationParts(5400)).toEqual({ value: 1.5, unit: 'hour' })
    const result = { documents: 3, errors: [], errorsTruncated: false, files: [], failed: 1 }
    expect(outcomeTone(job({ state: 'done', result }))).toBe('warning')
    expect(outcomeTone(job({ state: 'done', result: { ...result, failed: 0 } }))).toBe('success')
    expect(outcomeTone(job({ state: 'failed' }))).toBe('danger')
  })
})

describe('export model', () => {
  const tree: ExportInit = { origin: 'tree', connectionId: 'c', database: 'db' }

  it('needs a collection for tree exports and builds namespaces', () => {
    const draft = initialDraft(tree)
    expect(buildSource(tree, draft)).toBeNull()
    expect(stepComplete('source', tree, draft, false)).toBe(false)
    const two = { ...draft, collections: ['a', 'b'] }
    expect(buildSource(tree, two)).toEqual({
      kind: 'namespaces',
      namespaces: [
        { database: 'db', collection: 'a' },
        { database: 'db', collection: 'b' }
      ]
    })
    expect(isMultiFile(tree, two)).toBe(true)
    expect(defaultFileName(tree, two)).toBe('db.zip')
  })

  it('sends the query of a single collection only when not empty', () => {
    const draft = { ...initialDraft(tree), collections: ['a'] }
    expect(buildSource(tree, draft)).not.toHaveProperty('query')
    const filtered = { ...draft, query: { ...draft.query, filter: '{ x: 1 }' } }
    expect(buildSource(tree, filtered)).toMatchObject({ query: { filter: '{ x: 1 }' } })
  })

  it('exports a query result whole or the page on screen', () => {
    const id = new ObjectId()
    const init: ExportInit = {
      origin: 'query',
      connectionId: 'c',
      database: 'db',
      collection: 'a',
      query: { filter: '{}', projection: '', sort: '', skip: 0, limit: 0 },
      page: [{ _id: id, n: new Int32(1) }],
      readPreference: 'secondary'
    }
    const draft = { ...initialDraft(init), path: 'C:/out/a.json' }
    const whole = buildExportRequest(init, draft, false)
    expect(whole).toMatchObject({
      source: { kind: 'namespaces', query: { filter: '{}' } },
      target: { kind: 'file', path: 'C:/out/a.json' },
      readPreference: 'secondary'
    })
    const page = buildSource(init, { ...draft, scope: 'page' })
    expect(page?.kind).toBe('documents')
    if (page?.kind === 'documents') {
      const docs = fromIpc<{ _id: ObjectId; n: Int32 }[]>(page.documents)
      expect(docs[0]?._id.equals(id)).toBe(true)
      expect(docs[0]?.n).toBeInstanceOf(Int32)
    }
  })

  it('downloads in server mode and names files safely', () => {
    const init: ExportInit = { origin: 'shell', connectionId: 'c', database: 'db', documents: [{}] }
    const draft = initialDraft(init)
    expect(buildExportRequest(init, draft, true)?.target).toEqual({ kind: 'download' })
    expect(buildExportRequest(init, draft, false)).toBeNull()
    expect(
      defaultFileName(init, {
        ...draft,
        format: 'csv',
        options: { ...draft.options, compression: 'gzip' }
      })
    ).toBe('db-shell.csv.gz')
    expect(safeFileName('a:b/c?')).toBe('a_b_c_')
    expect(safeFileName('..')).toBe('export')
  })

  it('names Excel and zipped exports; Excel drops gzip', () => {
    const init: ExportInit = { origin: 'tree', connectionId: 'c', database: 'db', collection: 'a' }
    const draft = initialDraft(init)
    const gz = { ...draft, options: { ...draft.options, compression: 'gzip' as const } }
    const excel = withFormat(gz, 'xlsx')
    expect(excel.options.compression).toBe('none')
    expect(defaultFileName(init, excel)).toBe('a.xlsx')
    expect(saveDialogFormat(init, excel)).toBe('xlsx')
    expect(withFormat(gz, 'csv').options.compression).toBe('gzip')
    const zipped = { ...excel, options: { ...excel.options, compression: 'zip' as const } }
    expect(defaultFileName(init, zipped)).toBe('a.zip')
    expect(saveDialogFormat(init, zipped)).toBe('zip')
    expect(buildExportRequest(init, { ...zipped, path: 'C:/a.zip' }, false)?.target).toEqual({
      kind: 'file',
      path: 'C:/a.zip'
    })
  })

  it('toggles keeping the given order', () => {
    expect(toggleIn(['c'], 'a', ['a', 'b', 'c'])).toEqual(['a', 'c'])
    expect(toggleIn(['a', 'c'], 'a', ['a', 'b', 'c'])).toEqual(['c'])
  })
})

describe('import model', () => {
  const file = { ref: { kind: 'path' as const, path: 'C:/x/people.csv' }, name: 'people.csv' }

  it('parses upsert keys', () => {
    expect(parseKeys(' email , tenant, email ,')).toEqual(['email', 'tenant'])
    expect(parseKeys('  ')).toEqual(['_id'])
  })

  it('blocks until file, target, unlock and drop confirmation', () => {
    const base = initialImportDraft({ connectionId: 'c', database: 'db', collection: 'people' })
    const flags = { locked: false, typedConfirmation: true }
    expect(importBlocker(base, flags)).toBe('noFile')
    const withFile = { ...base, file }
    expect(importBlocker(withFile, flags)).toBeNull()
    expect(importBlocker(withFile, { ...flags, locked: true })).toBe('locked')
    const drop = { ...withFile, options: { ...withFile.options, mode: 'dropInsert' as const } }
    expect(importBlocker(drop, flags)).toBe('dropNotConfirmed')
    expect(importBlocker({ ...drop, dropConfirmed: true }, flags)).toBe('nameNotTyped')
    const typed = { ...drop, dropConfirmed: true, confirmName: 'people' }
    expect(importBlocker(typed, flags)).toBeNull()
    expect(buildImportRequest('c', typed, true)).toMatchObject({
      confirmName: 'people',
      options: { mode: 'dropInsert', restoreIndexes: false }
    })
    expect(buildImportRequest('c', typed, false)).not.toHaveProperty('confirmName')
  })
})

describe('zip imports', () => {
  const zip = { ref: { kind: 'path' as const, path: 'C:/x/dump.zip' }, name: 'dump.zip' }
  const base = { ...initialImportDraft({ connectionId: 'c', database: 'db' }), file: zip }
  const response = { documents: toIpc([]), fields: [] }

  it('takes the entries and the entry read from the preview', () => {
    const several = withPreviewEntries(base, { ...response, entries: ['a.csv', 'b.bson'] })
    expect(several.entries).toEqual(['a.csv', 'b.bson'])
    expect(
      importBlocker({ ...several, collection: 'x' }, { locked: false, typedConfirmation: false })
    ).toBe('noEntry')
    const chosen = withEntry(several, 'b.bson')
    expect(chosen).toMatchObject({ entry: 'b.bson', format: 'bson' })
    expect(buildImportPreviewRequest(chosen)?.entry).toBe('b.bson')
    expect(buildImportRequest('c', { ...chosen, collection: 'x' }, false)?.entry).toBe('b.bson')

    const single = withPreviewEntries(base, { ...response, entries: ['a.csv'], entry: 'a.csv' })
    expect(single).toMatchObject({ entry: 'a.csv', format: 'csv' })
    // The same answer again changes nothing (no preview loop).
    expect(withPreviewEntries(single, { ...response, entries: ['a.csv'], entry: 'a.csv' })).toBe(
      single
    )
    expect(withPreviewEntries(base, response)).toBe(base)
  })
})

describe('csv fields and dialog switch', () => {
  const field = (path: string, ...types: string[]): SampledField => ({
    path,
    count: 1,
    types: types.map((type) => ({ type, count: 1 }))
  })
  const sample = [
    field('a', 'string'),
    field('_id', 'objectId'),
    field('caller', 'object'),
    field('caller.name', 'string'),
    field('legs', 'array'),
    field('legs.to', 'string')
  ]

  it('flattens sub-documents but not arrays, _id first', () => {
    expect(csvFieldsFromSample(sample, true).map((f) => f.path)).toEqual([
      '_id',
      'a',
      'caller.name',
      'legs'
    ])
    expect(csvFieldsFromSample(sample, false).map((f) => f.path)).toEqual([
      '_id',
      'a',
      'caller',
      'legs'
    ])
  })

  it('offers the Export / Import switch for one tree collection only', () => {
    expect(
      switchTarget({
        kind: 'export',
        init: { origin: 'tree', connectionId: 'c', database: 'db', collection: 'a' }
      })
    ).toEqual({ connectionId: 'c', database: 'db', collection: 'a' })
    expect(switchTarget({ kind: 'export', init: { origin: 'tree', connectionId: 'c' } })).toBeNull()
    expect(switchTarget({ kind: 'import', init: { connectionId: 'c', database: 'db' } })).toBeNull()
  })
})
