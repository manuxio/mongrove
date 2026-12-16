import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { MAX_SHELL_CODE_LENGTH } from '@shared/types/shell'
import { describe, expect, it, vi } from 'vitest'
import { IpcRequestError } from './errors'
import type { InvokeEventLike, InvokeHandler, IpcRegistrar, RequestValidator } from './handler'
import {
  registerShellIpc,
  shellOwnerOf,
  validateShellCompleteRequest,
  validateShellEvaluateRequest,
  validateShellSessionRequest,
  validateShellSetLockedRequest,
  validateShellStartRequest,
  type ShellSessions
} from './shell'

describe('shell request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    expect(
      validateShellStartRequest({ connectionId: 'c', database: 'test', locked: true, extra: 1 })
    ).toEqual({ connectionId: 'c', database: 'test', locked: true })
    expect(
      validateShellEvaluateRequest({ sessionId: 's', runId: 'r', code: 'db.x.find()', more: 1 })
    ).toEqual({ sessionId: 's', runId: 'r', code: 'db.x.find()' })
    // Empty code is a valid (no-op) run.
    expect(validateShellEvaluateRequest({ sessionId: 's', runId: 'r', code: '' })).toEqual({
      sessionId: 's',
      runId: 'r',
      code: ''
    })
    expect(validateShellCompleteRequest({ sessionId: 's', code: 'db.' })).toEqual({
      sessionId: 's',
      code: 'db.'
    })
    expect(validateShellSetLockedRequest({ sessionId: 's', locked: false })).toEqual({
      sessionId: 's',
      locked: false
    })
    expect(validateShellSessionRequest({ sessionId: 's' })).toEqual({ sessionId: 's' })
    expect(
      validateShellEvaluateRequest({
        sessionId: 's',
        runId: 'r',
        code: 'x'.repeat(MAX_SHELL_CODE_LENGTH)
      }).code
    ).toHaveLength(MAX_SHELL_CODE_LENGTH)
  })

  it('rejects wrong shapes', () => {
    const bad: [(raw: unknown) => unknown, unknown][] = [
      [validateShellStartRequest, { connectionId: 'c', database: 'test' }],
      [validateShellStartRequest, { connectionId: 'c', database: 'test', locked: 'yes' }],
      [validateShellStartRequest, { connectionId: '', database: 'test', locked: false }],
      [validateShellStartRequest, { connectionId: 'c', database: '', locked: false }],
      [validateShellStartRequest, { connectionId: 'c', database: 1, locked: false }],
      [validateShellStartRequest, null],
      [validateShellStartRequest, []],
      [validateShellEvaluateRequest, { sessionId: 's', runId: 'r' }],
      [validateShellEvaluateRequest, { sessionId: 's', runId: 'r', code: 1 }],
      [validateShellEvaluateRequest, { sessionId: 's', runId: '', code: '' }],
      [validateShellEvaluateRequest, { sessionId: 's', runId: 'r'.repeat(101), code: '' }],
      [
        validateShellEvaluateRequest,
        { sessionId: 's', runId: 'r', code: 'x'.repeat(MAX_SHELL_CODE_LENGTH + 1) }
      ],
      [validateShellCompleteRequest, { sessionId: 's' }],
      [validateShellCompleteRequest, { sessionId: 's', code: {} }],
      [validateShellSetLockedRequest, { sessionId: 's', locked: 1 }],
      [validateShellSessionRequest, {}],
      [validateShellSessionRequest, { sessionId: 's'.repeat(101) }],
      [validateShellSessionRequest, { sessionId: 5 }],
      [validateShellSessionRequest, 's']
    ]
    for (const [validate, raw] of bad) {
      expect(() => validate(raw)).toThrow(IpcRequestError)
    }
  })
})

describe('shell owner', () => {
  it('is the sending webContents in the desktop app', () => {
    expect(shellOwnerOf({ senderFrame: null, sender: { id: 7 } })).toEqual({ key: 'window:7' })
  })

  it("is the browser tab's socket in server mode, with the user's sub", () => {
    const event: InvokeEventLike = {
      senderFrame: null,
      sender: { id: 3 },
      user: {
        user: { sub: 'alice', name: 'Alice', isAdmin: true, groups: [] },
        sessionId: 'session',
        socketId: 3
      }
    }
    expect(shellOwnerOf(event)).toEqual({ key: 'socket:3', sub: 'alice' })
  })

  it('is refused without a sender', () => {
    expect(() => shellOwnerOf({ senderFrame: null })).toThrow(IpcRequestError)
  })
})

describe('registerShellIpc', () => {
  type AnyHandler = (request: unknown, event: InvokeEventLike) => unknown
  const setup = (
    deps: Partial<Parameters<typeof registerShellIpc>[1]> = {}
  ): { handlers: Map<InvokeChannel, AnyHandler>; shell: ShellSessions } => {
    const handlers = new Map<InvokeChannel, AnyHandler>()
    const registrar: IpcRegistrar = {
      handle<C extends InvokeChannel>(
        channel: C,
        handler: InvokeHandler<C>,
        _validate: RequestValidator<C>
      ) {
        handlers.set(channel, handler as AnyHandler)
      }
    }
    const shell: ShellSessions = {
      start: vi.fn(() =>
        Promise.resolve({ sessionId: 's', runtimeVersion: '1', readOnly: false, timeLimitMs: 0 })
      ),
      evaluate: vi.fn(),
      complete: vi.fn(),
      setLocked: vi.fn(),
      interrupt: vi.fn(),
      restart: vi.fn(),
      close: vi.fn()
    }
    registerShellIpc(registrar, { shell, ...deps })
    return { handlers, shell }
  }

  it('registers every shell channel', () => {
    expect([...setup().handlers.keys()].sort()).toEqual(Object.values(IPC.shell).sort())
  })

  it('passes the owner derived from the event to the service', async () => {
    const onStarted = vi.fn()
    const { handlers, shell } = setup({ onStarted })
    const event: InvokeEventLike = { senderFrame: null, sender: { id: 4 } }
    const start = { connectionId: 'c', database: 'test', locked: false }
    await handlers.get(IPC.shell.start)?.(start, event)
    expect(shell.start).toHaveBeenCalledWith({ key: 'window:4' }, start)
    expect(onStarted).toHaveBeenCalledWith({ key: 'window:4' }, event)

    handlers.get(IPC.shell.close)?.({ sessionId: 's' }, event)
    expect(shell.close).toHaveBeenCalledWith({ key: 'window:4' }, { sessionId: 's' })
  })

  it('does not start when the start check refuses', async () => {
    const checkStart = vi.fn(() => {
      throw new IpcRequestError('errors:connection.notConnected', 'Connection is not open')
    })
    const { handlers, shell } = setup({ checkStart })
    const start = handlers.get(IPC.shell.start)
    await expect(
      Promise.resolve().then(() =>
        start?.(
          { connectionId: 'c', database: 'test', locked: false },
          { senderFrame: null, sender: { id: 1 } }
        )
      )
    ).rejects.toThrow(IpcRequestError)
    expect(shell.start).not.toHaveBeenCalled()
  })
})
