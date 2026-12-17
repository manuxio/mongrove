import { IPC } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { SchemaAnalysisService } from '../services/schema/schema-analysis-service'
import type { SchemaService } from '../services/schema/schema-service'
import type { IpcRegistrar } from './handler'
import {
  registerSchemaIpc,
  validateSchemaAnalysisRequest,
  validateSchemaOperationRequest,
  validateSchemaSampleRequest
} from './schema'

const ref = { connectionId: 'c1', database: 'db', collection: 'c' }

describe('validateSchemaSampleRequest', () => {
  it('accepts a collection ref with an optional sample size', () => {
    expect(validateSchemaSampleRequest(ref)).toEqual(ref)
    expect(validateSchemaSampleRequest({ ...ref, sampleSize: 200 })).toEqual({
      ...ref,
      sampleSize: 200
    })
  })

  it('rejects bad sizes and refs', () => {
    for (const sampleSize of [0, 1001, 1.5, '10']) {
      expect(() => validateSchemaSampleRequest({ ...ref, sampleSize })).toThrow()
    }
    expect(() => validateSchemaSampleRequest({ ...ref, collection: '' })).toThrow()
  })
})

describe('validateSchemaAnalysisRequest', () => {
  const valid = {
    ...ref,
    operationId: 'op-1',
    sampleSize: 100_000,
    filter: "{ status: 'open' }",
    readPreference: 'secondary',
    maxTimeMS: 0,
    extra: 'dropped'
  }

  it('accepts a valid request and drops unknown keys', () => {
    const request = validateSchemaAnalysisRequest(valid)
    expect(request).toEqual({ ...valid, extra: undefined })
    expect('extra' in request).toBe(false)
    expect(validateSchemaAnalysisRequest({ ...ref, operationId: 'x', sampleSize: 1 })).toEqual({
      ...ref,
      operationId: 'x',
      sampleSize: 1
    })
  })

  it('rejects sizes, filters, options and ids that are not valid', () => {
    for (const patch of [
      { sampleSize: 0 },
      { sampleSize: 100_001 },
      { sampleSize: 2.5 },
      { sampleSize: '10' },
      { filter: 3 },
      { filter: 'x'.repeat(100_001) },
      { readPreference: 'anywhere' },
      { maxTimeMS: -1 },
      { operationId: '' },
      { collection: '' }
    ]) {
      expect(
        () => validateSchemaAnalysisRequest({ ...valid, ...patch }),
        JSON.stringify(patch).slice(0, 80)
      ).toThrow()
    }
  })

  it('validates progress and cancel requests', () => {
    expect(validateSchemaOperationRequest({ operationId: 'x' })).toEqual({ operationId: 'x' })
    expect(() => validateSchemaOperationRequest({})).toThrow()
  })
})

describe('registration', () => {
  it('forwards analyze, progress and cancel to the analysis service', async () => {
    const handlers = new Map<string, (request: unknown) => unknown>()
    const registrar = {
      handle: (
        channel: string,
        handler: (request: never) => unknown,
        validate: (raw: unknown) => unknown
      ) => handlers.set(channel, (raw) => handler(validate(raw) as never))
    } as unknown as IpcRegistrar
    const analysis = {
      analyze: vi.fn().mockResolvedValue({ fields: [] }),
      progress: vi.fn().mockReturnValue({ sampled: 3, sampleSize: 10 }),
      cancel: vi.fn().mockResolvedValue(undefined)
    }
    registerSchemaIpc(
      registrar,
      { sample: vi.fn() } as unknown as SchemaService,
      analysis as unknown as SchemaAnalysisService
    )
    await handlers.get(IPC.schema.analyze)?.({ ...ref, operationId: 'op', sampleSize: 10 })
    expect(await handlers.get(IPC.schema.analysisProgress)?.({ operationId: 'op' })).toEqual({
      sampled: 3,
      sampleSize: 10
    })
    await handlers.get(IPC.schema.cancelAnalysis)?.({ operationId: 'op' })
    expect(analysis.analyze).toHaveBeenCalledWith(expect.objectContaining({ sampleSize: 10 }))
    expect(analysis.cancel).toHaveBeenCalledWith('op')
  })
})
