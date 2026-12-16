import { Decimal128, Double, Int32, Long, ObjectId } from 'bson'
import { fromIpc } from '@shared/bson-serialize'
import { formatDocuments } from '@shared/documents/copy-format'
import type { PasteDocumentsRequest, PasteDocumentsResponse } from '@shared/types/paste'
import { afterEach, describe, expect, it } from 'vitest'
import { clearInternalCopy, rememberCopy } from '../internal-clipboard'
import { pasteIntoDocument } from './editor-paste'
import { buildPreview, keepsId, validDocuments } from './paste-model'
import { writePastedDocuments } from './paste-write'

const target = { connectionId: 'c', database: 'db', collection: 'col' }

afterEach(() => clearInternalCopy())

describe('buildPreview', () => {
  it('uses the internal copy when the text has not changed: exact types survive', () => {
    const documents = [
      {
        _id: new ObjectId(),
        d: new Double(1),
        l: Long.fromNumber(2),
        m: Decimal128.fromString('3')
      }
    ]
    const text = formatDocuments(documents, 'relaxed')
    rememberCopy(text, documents)
    const preview = buildPreview(text.replace(/\n/g, '\r\n'), 'keep')
    expect(preview.internal).toBe(true)
    expect(validDocuments(preview)).toEqual(documents)
    // Relaxed text alone would have turned the Double 1 into an Int32.
    expect(buildPreview(`${text} `, 'keep').internal).toBe(false)
    expect(validDocuments(buildPreview(`${text} `, 'keep'))[0]?.d).toEqual(new Int32(1))
  })

  it('parses the text with another numeric mode, and counts valid and invalid documents', () => {
    const text = '{ a: 1 }'
    rememberCopy(text, [{ a: new Int32(1) }])
    const preview = buildPreview(`${text}\n{ b: `, 'int64')
    expect(preview.internal).toBe(false)
    expect(preview).toMatchObject({ valid: 1, invalid: 1 })
    expect(validDocuments(preview)[0]?.a).toEqual(Long.fromNumber(1))
  })

  it('tells whether a document keeps its _id', () => {
    expect(keepsId({ _id: 1 }, 'skip')).toBe(true)
    expect(keepsId({ _id: 1 }, 'generate')).toBe(false)
    expect(keepsId({ a: 1 }, 'replace')).toBe(false)
  })
})

describe('writePastedDocuments', () => {
  const documents = Array.from({ length: 5 }, (_, i) => ({ _id: new Int32(i) }))

  it('sends batches in order, reports progress and sums the results', async () => {
    const sent: PasteDocumentsRequest[] = []
    const progress: number[] = []
    const summary = await writePastedDocuments({
      target,
      documents,
      idMode: 'skip',
      batchSize: 2,
      onProgress: (written) => progress.push(written),
      send: (request) => {
        sent.push(request)
        const count = fromIpc<unknown[]>(request.documents).length
        const response: PasteDocumentsResponse = {
          inserted: count - 1,
          replaced: 0,
          skipped: 0,
          failed: [{ index: 0, errorCode: 'errors:documents.writeFailed', errorMessage: 'x' }],
          stopped: false
        }
        return Promise.resolve(response)
      }
    })
    expect(sent).toHaveLength(3)
    expect(sent[0]).toMatchObject({ ...target, idMode: 'skip' })
    expect(progress).toEqual([2, 4, 5])
    expect(summary.inserted).toBe(2)
    expect(summary.failed.map((f) => f.index)).toEqual([0, 2, 4])
    expect(summary).toMatchObject({ notWritten: 0, cancelled: false, stopped: false })
  })

  it('stops between batches when cancelled, and on a stopped batch', async () => {
    const controller = new AbortController()
    const cancelled = await writePastedDocuments({
      target,
      documents,
      idMode: 'skip',
      batchSize: 2,
      signal: controller.signal,
      send: () => {
        controller.abort()
        return Promise.resolve({ inserted: 2, replaced: 0, skipped: 0, failed: [], stopped: false })
      }
    })
    expect(cancelled).toMatchObject({ inserted: 2, notWritten: 3, cancelled: true })

    const stopped = await writePastedDocuments({
      target,
      documents,
      idMode: 'stop',
      batchSize: 2,
      send: () =>
        Promise.resolve({
          inserted: 1,
          replaced: 0,
          skipped: 0,
          failed: [{ index: 1, errorCode: 'errors:documents.duplicateKey', errorMessage: '' }],
          stopped: true
        })
    })
    expect(stopped).toMatchObject({ inserted: 1, notWritten: 3, stopped: true })
  })

  it('keeps what was written when a request fails as a whole', async () => {
    let calls = 0
    const summary = await writePastedDocuments({
      target,
      documents,
      idMode: 'replace',
      confirmName: 'col',
      batchSize: 2,
      send: (request) => {
        expect(request.confirmName).toBe('col')
        calls++
        if (calls === 2) return Promise.reject(new Error('connection lost'))
        return Promise.resolve({ inserted: 0, replaced: 2, skipped: 0, failed: [], stopped: false })
      }
    })
    expect(summary).toMatchObject({ replaced: 2, notWritten: 3 })
    expect(summary.error).toBeInstanceOf(Error)
  })
})

describe('pasteIntoDocument', () => {
  const draft = { _id: new Int32(1), a: 'old', b: new Int32(2) }

  it('adds new fields and replaces existing ones', () => {
    const result = pasteIntoDocument(draft, '{ a: "new", c: NumberLong(3) }', true)
    expect(result).toEqual({
      ok: true,
      document: { _id: new Int32(1), a: 'new', b: new Int32(2), c: Long.fromNumber(3) },
      keys: ['a', 'c'],
      idKept: false
    })
  })

  it('keeps the _id of an existing document, takes it when adding', () => {
    const edit = pasteIntoDocument(draft, '{ _id: 9, a: 1 }', true)
    expect(edit).toMatchObject({ ok: true, keys: ['a'], idKept: true })
    const add = pasteIntoDocument({}, '{ _id: 9 }', false)
    expect(add).toMatchObject({ ok: true, document: { _id: new Int32(9) }, keys: ['_id'] })
  })

  it('uses the internal copy with its exact types', () => {
    const text = '{ "d": 1 }'
    rememberCopy(text, [{ d: new Double(1) }])
    expect(pasteIntoDocument({}, text, false)).toMatchObject({ document: { d: new Double(1) } })
  })

  it('refuses several documents and invalid text', () => {
    expect(pasteIntoDocument(draft, '{ a: 1 } { a: 2 }', true)).toEqual({
      ok: false,
      reason: 'notOne'
    })
    expect(pasteIntoDocument(draft, '', true)).toEqual({ ok: false, reason: 'notOne' })
    const invalid = pasteIntoDocument(draft, '{ a: }', true)
    expect(invalid).toMatchObject({ ok: false, reason: 'invalid' })
  })
})
