import { randomBytes } from 'node:crypto'

/**
 * Where desktop prompts appear. `show` sends the request to one window (the focused one, or
 * one it opens) and brings Mongrove to the front; it returns false when no window can show it.
 * `closed` tells every window that a request is no longer pending.
 */
export interface PromptTarget<R> {
  show(request: R): boolean
  closed(id: string): void
}

export interface PromptQueueOptions {
  timeoutMs: number
  now?: () => number
}

interface Pending<Q, A> {
  id: string
  question: Q
  resolve: (answer: A | 'timeout' | 'noWindow' | 'cancelled') => void
  shown?: { expiresAt: string; timer: ReturnType<typeof setTimeout> }
}

export type PromptOutcome<A> = A | 'timeout' | 'noWindow' | 'cancelled'

/**
 * A queue of questions to the user, shown one at a time in a modal (MCP write confirmations,
 * new-client approvals). Each one gets its own `timeoutMs` from when it is shown; at the
 * deadline it resolves `timeout` (callers deny). Electron-free: the target is injected.
 */
export class PromptQueue<Q, A, R extends { id: string; expiresAt: string }> {
  private readonly queue: Pending<Q, A>[] = []
  private readonly now: () => number

  constructor(
    private readonly target: PromptTarget<R>,
    private readonly toRequest: (question: Q, id: string, expiresAt: string) => R,
    private readonly options: PromptQueueOptions
  ) {
    this.now = options.now ?? (() => Date.now())
  }

  ask(question: Q): Promise<PromptOutcome<A>> {
    return new Promise((resolve) => {
      this.queue.push({ id: randomBytes(16).toString('base64url'), question, resolve })
      if (this.queue.length === 1) this.showHead()
    })
  }

  /** The user's answer to the request shown now; false when it is not (or no longer) shown. */
  answer(id: string, answer: A): boolean {
    const head = this.queue[0]
    if (!head || head.id !== id || !head.shown) return false
    this.settle(head, answer)
    return true
  }

  /** The request shown now (a window that just opened asks for it). */
  current(): R | null {
    const head = this.queue[0]
    return head?.shown ? this.toRequest(head.question, head.id, head.shown.expiresAt) : null
  }

  /** Requests waiting or shown. */
  get size(): number {
    return this.queue.length
  }

  /** Resolves every request with `cancelled` (pause, shutdown). */
  cancelAll(): void {
    for (const pending of [...this.queue]) this.settle(pending, 'cancelled')
  }

  /** Resolves the requests matching `predicate` with `cancelled`. */
  cancel(predicate: (question: Q) => boolean): void {
    for (const pending of [...this.queue]) {
      if (predicate(pending.question)) this.settle(pending, 'cancelled')
    }
  }

  private showHead(): void {
    const head = this.queue[0]
    if (!head || head.shown) return
    const expiresAt = new Date(this.now() + this.options.timeoutMs).toISOString()
    const timer = setTimeout(() => this.settle(head, 'timeout'), this.options.timeoutMs)
    timer.unref?.()
    head.shown = { expiresAt, timer }
    if (!this.target.show(this.toRequest(head.question, head.id, expiresAt))) {
      this.settle(head, 'noWindow')
    }
  }

  private settle(pending: Pending<Q, A>, outcome: PromptOutcome<A>): void {
    const index = this.queue.indexOf(pending)
    if (index === -1) return
    this.queue.splice(index, 1)
    if (pending.shown) {
      clearTimeout(pending.shown.timer)
      this.target.closed(pending.id)
    }
    pending.resolve(outcome)
    if (index === 0) this.showHead()
  }
}
