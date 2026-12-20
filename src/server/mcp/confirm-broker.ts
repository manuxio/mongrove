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
import type { McpConfirmRelay, RelayAnswer } from './confirm-relay'

/** Where a request is shown: a tab of this replica, or another replica (through the relay). */
type Shown = { kind: 'local'; socketId: number } | { kind: 'remote'; replica: string }

interface Pending {
  id: string
  sub: string
  question: McpConfirmQuestion
  resolve: (result: McpConfirmResult) => void
  /** Set once shown, with its timer. */
  shown?: Shown
  timer?: ReturnType<typeof setTimeout>
  /** True while the target is being chosen (it may ask the state database). */
  choosing?: boolean
  /** Replicas that gave the request back, with the activity their tabs had then. */
  returnedBy: Map<string, number>
}

/** A request of another replica shown on a tab of this one. */
interface Hosted {
  sub: string
  socketId: number
  request: McpConfirmRequest
}

export interface McpConfirmBrokerOptions {
  timeoutMs?: number
  now?: () => number
  /** With several replicas: reaches the user's tabs on the other replicas. */
  relay?: McpConfirmRelay
  log?: (message: string) => void
}

/**
 * Write confirmations in server mode (features/mcp-server.md, "Write confirmation"): the
 * request goes to the user's most recently active browser tab as `mcp:confirmRequest`; the
 * tab answers with `mcp:answerConfirmation`. Requests of one user are queued and shown one at
 * a time, each with its own 60 seconds from when it is shown. Without an open tab the call
 * is denied at once (`noSession`); at the deadline it is denied (`timeout`). Every request
 * that stops being pending is announced with `mcp:confirmClosed` to the user's tabs.
 *
 * With a relay (several replicas, features/server-replicas.md), the most recent tab is
 * chosen among the user's tabs on every replica; a request shown on another replica travels
 * through the state database, and this replica keeps its queue and deadline. A tab that
 * closes moves its request to the user's next most recent tab, on any replica.
 */
export class McpConfirmBroker implements McpConfirmPort {
  private readonly queues = new Map<string, Pending[]>()
  private readonly hosted = new Map<string, Hosted>()
  private readonly timeoutMs: number
  private readonly now: () => number
  private readonly relay: McpConfirmRelay | undefined
  private readonly log: (message: string) => void

  constructor(
    private readonly hub: SocketHub,
    options: McpConfirmBrokerOptions = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? MCP_CONFIRM_TIMEOUT_MS
    this.now = options.now ?? (() => Date.now())
    this.relay = options.relay
    this.log = options.log ?? ((message) => console.log(message))
    this.relay?.start({
      show: (id, sub, request) => this.host(id, sub, request),
      closed: (id, sub) => this.unhost(id, sub),
      answered: (id, sub, target, answer) => this.remoteAnswer(id, sub, target, answer),
      returned: (id, sub, target) => this.remoteReturned(id, sub, target)
    })
  }

  confirm(question: McpConfirmQuestion, caller: McpCaller): Promise<McpConfirmResult> {
    const sub = caller.sub
    if (sub === null) return Promise.resolve({ outcome: 'noSession' })
    // One replica: no tab here means no tab at all.
    if (!this.relay && this.hub.mostRecentOf(sub) === undefined) {
      return Promise.resolve({ outcome: 'noSession' })
    }
    return new Promise((resolve) => {
      const pending: Pending = {
        id: randomBytes(16).toString('base64url'),
        sub,
        question,
        resolve,
        returnedBy: new Map()
      }
      const queue = this.queues.get(sub) ?? []
      queue.push(pending)
      this.queues.set(sub, queue)
      if (queue.length === 1) void this.show(sub)
    })
  }

  /**
   * The user's answer from a tab of this replica. Only the user the request was sent to may
   * answer it, from the replica it was shown on.
   */
  async answer(sub: string, answer: McpConfirmAnswer): Promise<void> {
    const head = this.queues.get(sub)?.[0]
    if (head && head.id === answer.id && head.shown?.kind === 'local') {
      this.settle(head, outcomeOf({ decision: answer.decision, trust: answer.trust === true }))
      return
    }
    const hosted = this.hosted.get(answer.id)
    if (hosted && hosted.sub === sub && this.relay) {
      const recorded = await this.relay.answer(answer.id, sub, {
        decision: answer.decision,
        trust: answer.trust === true
      })
      if (recorded) return
    }
    throw new IpcRequestError(MCP_ERROR_CODES.confirmationClosed, 'Not pending')
  }

  /** A tab closed: a request shown there moves to the user's next most recent tab. */
  socketClosed(socketId: number): void {
    for (const [sub, queue] of this.queues) {
      const head = queue[0]
      if (head?.shown?.kind !== 'local' || head.shown.socketId !== socketId) continue
      this.unshow(head)
      void this.show(sub)
    }
    for (const [id, hosted] of [...this.hosted]) {
      if (hosted.socketId !== socketId) continue
      const next = this.hub.mostRecentOf(hosted.sub)
      if (next) {
        hosted.socketId = next.id
        this.hub.sendTo(next.id, IPC_EVENTS.mcp.confirmRequest, hosted.request)
        continue
      }
      this.hosted.delete(id)
      this.relayCall(() => this.relay?.giveBack(id), 'give back a confirmation')
    }
  }

  /** Denies everything pending and gives back what other replicas sent here (shutdown). */
  async close(): Promise<void> {
    for (const queue of [...this.queues.values()]) {
      for (const pending of [...queue]) this.settle(pending, { outcome: 'noSession' })
    }
    const relay = this.relay
    if (!relay) return
    const hosted = [...this.hosted.keys()]
    this.hosted.clear()
    await Promise.allSettled(hosted.map((id) => relay.giveBack(id)))
    await relay.stop()
  }

  /** Requests waiting or shown (tests and diagnostics). */
  pendingCount(sub?: string): number {
    if (sub !== undefined) return this.queues.get(sub)?.length ?? 0
    return [...this.queues.values()].reduce((sum, queue) => sum + queue.length, 0)
  }

  /** Requests of other replicas shown here (tests and diagnostics). */
  hostedCount(): number {
    return this.hosted.size
  }

  /** Shows the head of a user's queue on their most recent tab, or denies the queue. */
  private async show(sub: string): Promise<void> {
    const head = this.queues.get(sub)?.[0]
    if (!head || head.shown !== undefined || head.choosing) return
    let target: Shown | undefined
    if (!this.relay) {
      // One replica: decided at once (no await, so the tab gets the request synchronously).
      target = this.localTarget(sub)
    } else {
      head.choosing = true
      try {
        target = await this.chooseTarget(head, this.relay)
      } catch (error) {
        this.log(
          `[mcp] cannot look for the user's tabs on other replicas: ${(error as Error).message}`
        )
        target = this.localTarget(sub)
      } finally {
        head.choosing = false
      }
    }
    // Settled meanwhile (shutdown), or no longer the head.
    if (this.queues.get(sub)?.[0] !== head || head.shown !== undefined) return
    if (!target) {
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
    head.shown = target
    head.timer = setTimeout(() => this.settle(head, { outcome: 'timeout' }), this.timeoutMs)
    head.timer.unref()
    if (target.kind === 'local') {
      this.hub.sendTo(target.socketId, IPC_EVENTS.mcp.confirmRequest, request)
      return
    }
    const relay = this.relay
    if (!relay) return
    try {
      await relay.post(head.id, sub, target.replica, request)
    } catch (error) {
      this.log(`[mcp] cannot send a confirmation to another replica: ${(error as Error).message}`)
      if (head.shown !== target) return
      this.unshow(head)
      head.returnedBy.set(target.replica, Number.MAX_SAFE_INTEGER)
      void this.show(sub)
    }
  }

  private localTarget(sub: string): Shown | undefined {
    const local = this.hub.mostRecentOf(sub)
    return local ? { kind: 'local', socketId: local.id } : undefined
  }

  /** The user's most recently active tab: here, or on another replica. */
  private async chooseTarget(head: Pending, relay: McpConfirmRelay): Promise<Shown | undefined> {
    const local = this.hub.mostRecentOf(head.sub)
    const remote = await relay.mostRecentRemote(head.sub, head.returnedBy)
    if (local && (!remote || (local.lastActiveAt ?? 0) >= remote.lastActiveAt)) {
      return { kind: 'local', socketId: local.id }
    }
    if (remote) return { kind: 'remote', replica: remote.replica }
    return undefined
  }

  private unshow(pending: Pending): void {
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    delete pending.timer
    delete pending.shown
  }

  private settle(pending: Pending, result: McpConfirmResult): void {
    const queue = this.queues.get(pending.sub)
    const index = queue?.indexOf(pending) ?? -1
    if (!queue || index === -1) return
    queue.splice(index, 1)
    if (queue.length === 0) this.queues.delete(pending.sub)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    if (pending.shown?.kind === 'local') {
      this.hub.sendToUser(pending.sub, IPC_EVENTS.mcp.confirmClosed, { id: pending.id })
    } else if (pending.shown?.kind === 'remote') {
      // The target replica closes the dialog on its tabs when it sees the record closed.
      this.relayCall(() => this.relay?.close(pending.id), 'close a confirmation')
    }
    pending.resolve(result)
    if (index === 0) void this.show(pending.sub)
  }

  /** Origin side: the head shown on `target`, if `id` is it. */
  private remoteHead(id: string, sub: string, target: string): Pending | undefined {
    const head = this.queues.get(sub)?.[0]
    if (head?.id !== id || head.shown?.kind !== 'remote' || head.shown.replica !== target) {
      return undefined
    }
    return head
  }

  private remoteAnswer(id: string, sub: string, target: string, answer: RelayAnswer): void {
    const head = this.remoteHead(id, sub, target)
    if (head) this.settle(head, outcomeOf(answer))
  }

  private remoteReturned(id: string, sub: string, target: string): void {
    const head = this.remoteHead(id, sub, target)
    if (!head) return
    this.unshow(head)
    head.returnedBy.set(target, Date.now())
    void this.show(sub)
  }

  /** Target side: shows another replica's request on the user's most recent tab here. */
  private host(id: string, sub: string, request: McpConfirmRequest): void {
    const known = this.hosted.get(id)
    if (known) return
    const socket = this.hub.mostRecentOf(sub)
    if (!socket) {
      this.relayCall(() => this.relay?.giveBack(id), 'give back a confirmation')
      return
    }
    this.hosted.set(id, { sub, socketId: socket.id, request })
    this.hub.sendTo(socket.id, IPC_EVENTS.mcp.confirmRequest, request)
  }

  /** Target side: the origin settled a request shown here. */
  private unhost(id: string, sub: string): void {
    if (!this.hosted.delete(id)) return
    this.hub.sendToUser(sub, IPC_EVENTS.mcp.confirmClosed, { id })
  }

  private relayCall(call: () => Promise<void> | undefined, what: string): void {
    void Promise.resolve()
      .then(call)
      .catch((error: unknown) => {
        this.log(`[mcp] cannot ${what}: ${(error as Error).message}`)
      })
  }
}

function outcomeOf(answer: RelayAnswer): McpConfirmResult {
  return answer.decision === 'allow'
    ? { outcome: 'allowed', trust: answer.trust }
    : { outcome: 'denied' }
}
