import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SchemaSample } from '@shared/types/schema-sample'
import { useConnectionsStore } from '../connections/store'
import { invalidateConnection, loadSchemaSample, schemaKey, useSchemaCache } from './schema-cache'

const REF = { connectionId: 'c1', database: 'shop', collection: 'orders' }
const SAMPLE: SchemaSample = {
  sampled: 1,
  fields: [{ path: 'a', count: 1, types: [{ type: 'int', count: 1 }] }],
  truncated: false
}

type SampleFn = (ref: unknown) => Promise<SchemaSample>
let sample: Mock<SampleFn>

beforeEach(() => {
  sample = vi.fn<SampleFn>(() => Promise.resolve(SAMPLE))
  vi.stubGlobal('window', { api: { schema: { sample } } })
  useSchemaCache.setState({ entries: {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const entry = (): unknown => useSchemaCache.getState().entries[schemaKey(REF)]

describe('schema cache', () => {
  it('loads once and keeps the sample', async () => {
    await loadSchemaSample(REF)
    await loadSchemaSample(REF)
    expect(sample).toHaveBeenCalledTimes(1)
    expect(entry()).toEqual({ status: 'ready', sample: SAMPLE })
  })

  it('reloads on refresh', async () => {
    await loadSchemaSample(REF)
    await loadSchemaSample(REF, { force: true })
    expect(sample).toHaveBeenCalledTimes(2)
  })

  it('stores failures and retries them', async () => {
    sample.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    await loadSchemaSample(REF)
    expect(entry()).toEqual({ status: 'error', sample: null })
    await loadSchemaSample(REF)
    expect(entry()).toEqual({ status: 'ready', sample: SAMPLE })
  })

  it('drops the samples of a connection and ignores late answers', async () => {
    let resolve: (value: SchemaSample) => void = () => undefined
    sample.mockImplementationOnce(() => new Promise<SchemaSample>((r) => (resolve = r)))
    const pending = loadSchemaSample(REF)
    invalidateConnection('c1')
    resolve(SAMPLE)
    await pending
    expect(entry()).toBeUndefined()
  })

  it('forgets samples when the connection closes', async () => {
    useConnectionsStore.setState({ statuses: { c1: { connectionId: 'c1', state: 'connected' } } })
    await loadSchemaSample(REF)
    expect(entry()).toBeDefined()
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'disconnected' } }
    })
    expect(entry()).toBeUndefined()
  })
})
