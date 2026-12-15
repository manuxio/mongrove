import { randomBytes } from 'node:crypto'
import { IPC_EVENTS } from '@shared/ipc-contract'
import {
  MCP_CONFIRM_TIMEOUT_MS,
  MCP_ERROR_CODES,
  type McpConfirmAnswer,
  type McpConfirmRequest
} from '@shared/types/mcp'
import { IpcRequestError } from '../../main/ipc/errors'
import type {
  McpCaller,
  McpConfirmPort,
  McpConfirmQuestion,
  McpConfirmResult
} from '../../main/services/mcp/types'
import type { SocketHub } from '../ws/socket-hub'

interface Pending {
  id: string
  sub: string
  question: McpConfirmQuestion
  resolve: (result: McpConfirmResult) => void
  /** Set once shown: the socket it was sent to and its timer. */
  socketId?: number
  timer?: ReturnType<typeof setTimeout>
}

export interface McpConfirmBrokerOptions {
  timeoutMs?: number
  now?: () => number
}

/**
 * Write confirmations in server mode (features/mcp-server.md, "Write confirmation"): the
 * request goes to the user's most recently active browser tab as `mcp:confirmRequest`; the
 * tab answers with `mcp:answerConfirmation`. Requests of one user are queued and shown one at
 * a time, each with its own 60 seconds from when it is shown. Without an open tab the call
 * is denied at once (`noSession`); at the deadline it is denied (`timeout`). Every request
 * that stops being pending is announced with `mcp:confirmClosed` to the user's tabs.
 */
export class McpConfirmBroker implements McpConfirmPort {
  private readonly queues = new Map<string, Pending[]>()
  private readonly timeoutMs: number
  private readonly now: () => number

  constructor(
    private readonly hub: SocketHub,
    options: McpConfirmBrokerOptions = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? MCP_CONFIRM_TIMEOUT_MS
    this.now = options.now ?? (() => Date.now())
  }

  confirm(question: McpConfirmQuestion, caller: McpCaller): Promise<McpConfirmResult> {
    const sub = caller.sub
    if (sub === null || this.hub.mostRecentOf(sub) === undefined) {
      return Promise.resolve({ outcome: 'noSession' })
    }
    return new Promise((resolve) => {
      const pending: Pending = {
        id: randomBytes(16).toString('base64url'),
        sub,
        question,
        resolve
      }
      const queue = this.queues.get(sub) ?? []
      queue.push(pending)
      this.queues.set(sub, queue)
      if (queue.length === 1) this.show(sub)
    })
  }

  /** The user's answer. Only the user the request was sent to may answer it. */
  answer(sub: string, answer: McpConfirmAnswer): void {
    const head = this.queues.get(sub)?.[0]
    if (!head || head.id !== answer.id || head.socketId === undefined) {
      throw new IpcRequestError(MCP_ERROR_CODES.confirmationClosed, 'Not pending')
    }
    this.settle(
      head,
      answer.decision === 'allow'
        ? { outcome: 'allowed', trust: answer.trust === true }
        : { outcome: 'denied' }
    )
  }

  /** A tab closed: a request shown there moves to the user's other most recent tab. */
  socketClosed(socketId: number): void {
    for (const [sub, queue] of this.queues) {
      const head = queue[0]
      if (head?.socketId !== socketId) continue
      if (head.timer !== undefined) clearTimeout(head.timer)
      delete head.timer
      delete head.socketId
      this.show(sub)
    }
  }

  /** Denies everything pending (shutdown). */
  close(): void {
    for (const queue of [...this.queues.values()]) {
      for (const pending of [...queue]) this.settle(pending, { outcome: 'noSession' })
    }
  }

  /** Requests waiting or shown (tests and diagnostics). */
  pendingCount(sub?: string): number {
    if (sub !== undefined) return this.queues.get(sub)?.length ?? 0
    return [...this.queues.values()].reduce((sum, queue) => sum + queue.length, 0)
  }

  /** Shows the head of a user's queue on their most recent tab, or denies the queue. */
  private show(sub: string): void {
    const head = this.queues.get(sub)?.[0]
    if (!head || head.socketId !== undefined) return
    const socket = this.hub.mostRecentOf(sub)
    if (!socket) {
      for (const pending of [...(this.queues.get(sub) ?? [])]) {
        this.settle(pending, { outcome: 'noSession' })
      }
      return
    }
    const request: McpConfirmRequest = {
      ...head.question,
      id: head.id,
      expiresAt: new Date(this.now() + this.timeoutMs).toISOString()
    }
    head.socketId = socket.id
    head.timer = setTimeout(() => this.settle(head, { outcome: 'timeout' }), this.timeoutMs)
    head.timer.unref()
    this.hub.sendTo(socket.id, IPC_EVENTS.mcp.confirmRequest, request)
  }

  private settle(pending: Pending, result: McpConfirmResult): void {
    const queue = this.queues.get(pending.sub)
    const index = queue?.indexOf(pending) ?? -1
    if (!queue || index === -1) return
    queue.splice(index, 1)
    if (queue.length === 0) this.queues.delete(pending.sub)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    if (pending.socketId !== undefined) {
      this.hub.sendToUser(pending.sub, IPC_EVENTS.mcp.confirmClosed, { id: pending.id })
    }
    pending.resolve(result)
    if (index === 0) this.show(pending.sub)
  }
}
