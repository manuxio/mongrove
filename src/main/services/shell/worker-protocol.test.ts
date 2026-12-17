import { describe, expect, it } from 'vitest'
import { MAX_SHELL_VALUE_TEXT_LENGTH, SHELL_ERROR_CODES } from '@shared/types/shell'
import { parseWorkerMessage } from './worker-protocol'

const value = { type: null, ejson: { $numberInt: '1' }, text: '1', truncated: false }

describe('parseWorkerMessage', () => {
  it('accepts the messages of a well-behaved worker', () => {
    const messages = [
      { t: 'ready', runtimeVersion: '2.5.0' },
      { t: 'initError', message: 'failed' },
      { t: 'print', id: 1, values: [value, { ...value, hasMore: true, type: 'Cursor' }] },
      {
        t: 'result',
        id: 1,
        response: { ok: true, value, database: 'db', durationMs: 3 }
      },
      { t: 'result', id: 2, response: { ok: true, value: null, database: 'db', durationMs: 0 } },
      {
        t: 'result',
        id: 3,
        response: {
          ok: false,
          error: { name: 'E', message: 'm', code: 11000, mongroveCode: SHELL_ERROR_CODES.locked },
          database: 'db',
          durationMs: 1
        }
      },
      { t: 'completions', id: 4, items: [{ completion: 'db.items' }] },
      { t: 'interrupted' },
      { t: 'closed' }
    ]
    for (const message of messages) expect(parseWorkerMessage(message)).toEqual(message)
  })

  it('drops anything else', () => {
    const invalid: unknown[] = [
      null,
      'ready',
      [],
      { t: 'unknown' },
      { t: 'ready' },
      { t: 'print', id: -1, values: [] },
      { t: 'print', id: 1.5, values: [] },
      { t: 'print', id: 1, values: [{ ...value, text: 1 }] },
      {
        t: 'print',
        id: 1,
        values: [{ ...value, text: 'x'.repeat(MAX_SHELL_VALUE_TEXT_LENGTH + 1) }]
      },
      { t: 'print', id: 1, values: [{ ...value, ejson: { a: new Date() } }] },
      { t: 'print', id: 1, values: [{ ...value, ejson: { a: () => 1 } }] },
      { t: 'print', id: 1, values: Array.from({ length: 1001 }, () => value) },
      { t: 'result', id: 1, response: { ok: 'yes', database: 'db', durationMs: 1 } },
      { t: 'result', id: 1, response: { ok: true, value, database: 1, durationMs: 1 } },
      { t: 'result', id: 1, response: { ok: true, value, database: 'db', durationMs: NaN } },
      {
        t: 'result',
        id: 1,
        response: {
          ok: false,
          error: { name: 'E', message: 'm', mongroveCode: 'errors:anything.else' },
          database: 'db',
          durationMs: 1
        }
      },
      { t: 'completions', id: 1, items: [{ completion: 1 }] },
      { t: 'completions', id: 1, items: 'db' }
    ]
    for (const message of invalid)
      expect(parseWorkerMessage(message), JSON.stringify(message)).toBeNull()
  })

  it('refuses EJSON nested too deeply', () => {
    let ejson: unknown = 1
    for (let i = 0; i < 300; i++) ejson = [ejson]
    expect(parseWorkerMessage({ t: 'print', id: 1, values: [{ ...value, ejson }] })).toBeNull()
  })
})
