import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { toIpc } from '@shared/bson-serialize'
import { SHELL_ERROR_CODES, type ShellEvaluateResponse, type ShellValue } from '@shared/types/shell'
import { collectionShellCode } from './open'
import {
  appendConsole,
  calledMethods,
  canRun,
  consoleError,
  CONSOLE_OUTPUT,
  createShellTabState,
  destructiveConfirmation,
  echoText,
  finishMore,
  finishRun,
  fromShellTabSnapshot,
  MAX_ECHO_LINES,
  noticeReceived,
  operationName,
  printed,
  resultDocuments,
  resultJson,
  runFailed,
  sessionRestarted,
  sessionStarted,
  startMore,
  startRun,
  toShellTabSnapshot,
  type ShellTabState
} from './state'

const value = (raw: unknown, extra: Partial<ShellValue> = {}): ShellValue => ({
  type: null,
  ejson: toIpc(raw),
  text: JSON.stringify(raw),
  truncated: false,
  ...extra
})

const ok = (v: ShellValue | null, database = 'test'): ShellEvaluateResponse => ({
  ok: true,
  value: v,
  database,
  durationMs: 12
})

function ready(): ShellTabState {
  return sessionStarted(
    createShellTabState('db.c.find()'),
    { sessionId: 's1', runtimeVersion: '2.3.0', readOnly: false, timeLimitMs: 0 },
    false
  )
}

describe('console', () => {
  it('keeps the last lines and counts the dropped ones', () => {
    let state = createShellTabState()
    state = appendConsole(state, [{ kind: 'print', text: 'a\nb' }], 4)
    state = appendConsole(state, [{ kind: 'print', text: 'c\nd' }], 4)
    expect(state.consoleLines).toBe(4)
    state = appendConsole(state, [{ kind: 'notice', notice: { key: 'x' } }], 4)
    expect(state.console.map((e) => (e.kind === 'print' ? e.text : e.kind))).toEqual([
      'c\nd',
      'notice'
    ])
    expect(state.consoleLines).toBe(3)
    expect(state.droppedLines).toBe(2)
  })

  it('cuts a single entry longer than the limit to its last lines', () => {
    const state = appendConsole(
      createShellTabState(),
      [{ kind: 'print', text: '1\n2\n3\n4\n5' }],
      3
    )
    expect(state.console).toEqual([{ id: 1, kind: 'print', text: '3\n4\n5' }])
    expect(state.droppedLines).toBe(2)
    expect(state.consoleLines).toBe(3)
  })

  it('echoes at most MAX_ECHO_LINES lines of code', () => {
    expect(echoText('a\nb\n\n')).toBe('a\nb')
    const long = Array.from({ length: MAX_ECHO_LINES + 5 }, (_, i) => `l${i}`).join('\n')
    const echoed = echoText(long).split('\n')
    expect(echoed).toHaveLength(MAX_ECHO_LINES + 1)
    expect(echoed[echoed.length - 1]).toBe('…')
  })
})

describe('operation names', () => {
  it('lists the called methods, ignoring strings and comments', () => {
    expect(calledMethods('db.c.find({ a: ".drop()" }).limit(2) // x.remove()')).toEqual([
      'find',
      'limit'
    ])
    expect(calledMethods('db.c?.aggregate([])')).toEqual(['aggregate'])
  })

  it('takes the last known operation, else the result type', () => {
    expect(operationName('db.c.find().sort({ a: 1 }).limit(5)', 'Cursor')).toBe('find')
    expect(operationName('db.getCollection("x").aggregate([])', 'AggregationCursor')).toBe(
      'aggregate'
    )
    expect(operationName('const r = x', 'InsertOneResult')).toBe('insertOne')
    expect(operationName('r', 'Document')).toBeNull()
    expect(operationName('db.c.find(', null)).toBe('find')
  })
})

describe('result documents', () => {
  it('shows documents and cursor batches, not scalars', () => {
    const id = new ObjectId()
    expect(resultDocuments(value({ _id: id }))).toEqual([{ _id: id }])
    expect(resultDocuments(value([{ a: 1 }], { hasMore: false }))).toHaveLength(1)
    expect(resultDocuments(value([], { hasMore: false }))).toEqual([])
    expect(resultDocuments(value([]))).toBeNull()
    expect(resultDocuments(value(['a', 'b']))).toBeNull()
    expect(resultDocuments(value(42))).toBeNull()
    expect(resultDocuments(value(id))).toBeNull()
    expect(resultDocuments({ type: null, ejson: null, text: '[Function]', truncated: false })).toBe(
      null
    )
  })

  it('prints a batch as relaxed Extended JSON', () => {
    expect(JSON.parse(resultJson(toIpc([{ n: 1 }])))).toEqual([{ n: 1 }])
  })
})

describe('runs', () => {
  it('echoes the code, clears results and shows the console', () => {
    const state = startRun({ ...ready(), activeOutput: 'result-1' }, 'r1', 'db.c.find()')
    expect(state.status).toBe('running')
    expect(state.activeOutput).toBe(CONSOLE_OUTPUT)
    expect(state.console).toEqual([{ id: 1, kind: 'input', text: 'db.c.find()' }])
    expect(canRun(state)).toBe(false)
  })

  it('says once that a restored tab lost its variables', () => {
    const restored = { ...ready(), restored: true }
    const first = startRun(restored, 'r1', 'x')
    expect(first.console[0]).toMatchObject({
      kind: 'notice',
      notice: { key: 'notice.restoredSession' }
    })
    expect(first.restored).toBe(false)
  })

  it('keeps prints of the current run only', () => {
    const state = startRun(ready(), 'r1', 'print(1)')
    expect(printed(state, 'other', [value(1)]).console).toHaveLength(1)
    expect(printed(state, 'r1', [value(1), value(2)]).console).toHaveLength(3)
  })

  it('puts prints that arrive after the response before the value, in order', () => {
    let state = startRun(ready(), 'r1', 'loop')
    state = printed(state, 'r1', [value('a')])
    state = finishRun(state, 'r1', 'loop', ok(value('done')))
    state = printed(state, 'r1', [value('b')])
    state = printed(state, 'r1', [value('c')])
    expect(
      state.console.map((e) => (e.kind === 'notice' || e.kind === 'error' ? '' : e.text))
    ).toEqual(['loop', '"a"', '"b"', '"c"', '"done"'])
    // Still in place while the next run goes on; prints of older runs are dropped.
    const next = startRun(state, 'r2', 'x')
    const late = printed(next, 'r1', [value('d')])
    expect(late.console.map((e) => (e.kind === 'print' ? e.text : e.kind))).toEqual([
      'input',
      '"a"',
      '"b"',
      '"c"',
      '"d"',
      'result',
      'input'
    ])
    expect(printed(next, 'r0', [value('old')])).toBe(next)
  })

  it('opens a result tab for a cursor and names its operation', () => {
    const code = 'db.c.find({})'
    const running = startRun(ready(), 'r1', code)
    const done = finishRun(
      running,
      'r1',
      code,
      ok(value([{ a: 1 }, { a: 2 }], { type: 'Cursor', hasMore: true }))
    )
    expect(done.status).toBe('ready')
    expect(done.results).toHaveLength(1)
    expect(done.results[0]).toMatchObject({
      number: 1,
      operation: 'find',
      hasMore: true,
      canFetchMore: true,
      firstIndex: 0,
      durationMs: 12
    })
    expect(done.activeOutput).toBe(done.results[0]?.id)
    expect(done.console.at(-1)?.kind).toBe('result')
  })

  it('shows scalars in the console only and ignores stale responses', () => {
    const running = startRun(ready(), 'r1', '1 + 1')
    expect(finishRun(running, 'old', '1 + 1', ok(value(2)))).toBe(running)
    const done = finishRun(running, 'r1', '1 + 1', ok(value(2)))
    expect(done.results).toEqual([])
    expect(done.activeOutput).toBe(CONSOLE_OUTPUT)
    expect(finishRun(running, 'r1', 'x = 1', ok(null)).console).toHaveLength(1)
  })

  it('marks an interrupted run as stopped and keeps runtime errors untranslated', () => {
    const running = startRun(ready(), 'r1', 'sleep(1)')
    const fail = (error: { name: string; message: string; mongroveCode?: string }) =>
      finishRun(running, 'r1', 'sleep(1)', { ok: false, error, database: 'test', durationMs: 1 })
    const stopped = fail({
      name: 'MongroveError',
      message: 'x',
      mongroveCode: SHELL_ERROR_CODES.interrupted
    })
    expect(stopped.status).toBe('stopped')
    expect(stopped.console.at(-1)).toMatchObject({
      kind: 'error',
      error: { key: SHELL_ERROR_CODES.interrupted }
    })
    const failed = fail({ name: 'MongoServerError', message: 'boom' })
    expect(failed.status).toBe('ready')
    expect(failed.console.at(-1)).toMatchObject({
      kind: 'error',
      error: { name: 'MongoServerError', message: 'boom' }
    })
  })

  it('replaces the batch with the next one on More', () => {
    const code = 'db.c.find()'
    const shown = finishRun(
      startRun(ready(), 'r1', code),
      'r1',
      code,
      ok(value([{ a: 1 }, { a: 2 }], { type: 'Cursor', hasMore: true }))
    )
    const resultId = shown.results[0]?.id ?? ''
    const loading = startMore(shown, 'r2', resultId)
    expect(loading.results[0]?.loadingMore).toBe(true)
    expect(startMore(loading, 'r3', resultId)).toBe(loading)
    const next = finishMore(
      loading,
      'r2',
      ok(value([{ a: 3 }], { type: 'CursorIterationResult', hasMore: false }))
    )
    expect(next.results[0]).toMatchObject({ firstIndex: 2, hasMore: false, loadingMore: false })
    expect(next.results[0]?.documents).toEqual([{ a: new Int32(3) }])
    expect(next.status).toBe('ready')
  })

  it('handles runs that could not be sent', () => {
    const running = startRun(ready(), 'r1', 'x')
    const gone = runFailed(running, 'r1', { code: SHELL_ERROR_CODES.notFound, message: '' })
    expect(gone.status).toBe('error')
    expect(gone.session).toBeNull()
    expect(
      runFailed(running, 'r1', { code: SHELL_ERROR_CODES.startFailed, message: '' }).status
    ).toBe('crashed')
    expect(runFailed(running, 'r1', { code: SHELL_ERROR_CODES.busy, message: '' }).status).toBe(
      'ready'
    )
  })

  it('notes a restarted process and a user restart', () => {
    const crashed = noticeReceived({ ...ready(), status: 'crashed' }, 'shell:notice.restarted')
    expect(crashed.status).toBe('ready')
    expect(crashed.console.at(-1)).toMatchObject({ notice: { key: 'notice.restarted' } })
    const running = startRun(ready(), 'r1', 'x')
    expect(noticeReceived(running, 'shell:notice.restarted').status).toBe('running')
    const restarted = sessionRestarted({ ...running, results: [] })
    expect(restarted).toMatchObject({ status: 'ready', run: null, activeOutput: CONSOLE_OUTPUT })
    expect(restarted.console.at(-1)).toMatchObject({ notice: { key: 'notice.restartedByUser' } })
  })
})

describe('errors', () => {
  it('removes terminal colours from runtime messages', () => {
    const esc = String.fromCharCode(27)
    expect(
      consoleError({
        name: 'SyntaxError',
        message: `Unexpected token\n${esc}[31m> 1 |${esc}[39m x\n`
      })
    ).toEqual({ name: 'SyntaxError', message: 'Unexpected token\n> 1 | x' })
  })
})

describe('destructive confirmation', () => {
  it('asks only when the code has destructive calls', () => {
    expect(destructiveConfirmation('db.c.find()', true)).toBeNull()
    expect(destructiveConfirmation('// db.c.drop()', true)).toBeNull()
    const confirmation = destructiveConfirmation('db.c.find()\ndb.c.drop()', false)
    expect(confirmation).toEqual({ calls: [{ name: 'drop', line: 2 }], typed: false })
    expect(destructiveConfirmation('db.dropDatabase()', true)?.typed).toBe(true)
  })
})

describe('snapshots', () => {
  it('keeps the text and the panel size, and marks the tab as restored', () => {
    const state = { ...ready(), outputSize: 300, text: 'db.c.find()', scriptId: 's1' }
    const snapshot = toShellTabSnapshot(state)
    expect(snapshot).toEqual({ text: 'db.c.find()', outputSize: 300, scriptId: 's1' })
    const restored = fromShellTabSnapshot(JSON.parse(JSON.stringify(snapshot)))
    expect(restored).toMatchObject({
      text: 'db.c.find()',
      outputSize: 300,
      scriptId: 's1',
      restored: true,
      session: null,
      status: 'idle'
    })
  })

  it('drops invalid values', () => {
    expect(fromShellTabSnapshot(null)).toMatchObject({ text: '', outputSize: null })
    expect(fromShellTabSnapshot({ text: 42, outputSize: 'big' })).toMatchObject({
      text: '',
      outputSize: null
    })
    expect(fromShellTabSnapshot({ outputSize: 10 }).outputSize).toBeNull()
    expect(fromShellTabSnapshot({ text: 'x', scriptId: 42 }).scriptId).toBeNull()
  })
})

describe('opening', () => {
  it('pre-fills a find on the collection', () => {
    expect(collectionShellCode('orders')).toBe('db.getCollection("orders").find({})')
    expect(collectionShellCode('a"b')).toBe('db.getCollection("a\\"b").find({})')
  })
})
