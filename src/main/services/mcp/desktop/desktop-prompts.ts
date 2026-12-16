import {
  MCP_CONFIRM_TIMEOUT_MS,
  MCP_ERROR_CODES,
  type McpClientApprovalAnswer,
  type McpClientApprovalRequest,
  type McpConfirmAnswer,
  type McpConfirmRequest,
  type McpDesktopTransport,
  type McpPendingPrompts
} from '@shared/types/mcp'
import { IpcRequestError } from '../../../ipc/errors'
import type { McpConfirmPort, McpConfirmQuestion, McpConfirmResult } from '../types'
import { PromptQueue, type PromptTarget } from './prompt-queue'

/** A new client asking to connect. */
export interface ApprovalQuestion {
  client: string
  version: string | null
  transport: McpDesktopTransport
}

export interface DesktopPromptTargets {
  confirm: PromptTarget<McpConfirmRequest>
  approval: PromptTarget<McpClientApprovalRequest>
}

export interface DesktopPromptsOptions {
  /** 60 seconds unless a test says otherwise. */
  timeoutMs?: number
  now?: () => number
}

/**
 * The desktop app's questions to the user (features/mcp-server.md, "While it runs"): write
 * confirmations (the `McpConfirmPort` of the core) and new-client approvals, each a queue
 * shown one at a time in the focused window with a 60-second countdown. No answer, a closed
 * window or a cancellation (pause, shutdown) all deny.
 */
export class DesktopPrompts implements McpConfirmPort {
  private readonly confirmations: PromptQueue<
    McpConfirmQuestion,
    { trust: boolean } | 'deny',
    McpConfirmRequest
  >
  private readonly approvals: PromptQueue<ApprovalQuestion, boolean, McpClientApprovalRequest>

  constructor(targets: DesktopPromptTargets, options: DesktopPromptsOptions = {}) {
    const queueOptions = {
      timeoutMs: options.timeoutMs ?? MCP_CONFIRM_TIMEOUT_MS,
      ...(options.now ? { now: options.now } : {})
    }
    this.confirmations = new PromptQueue(
      targets.confirm,
      (question, id, expiresAt) => ({ ...question, id, expiresAt }),
      queueOptions
    )
    this.approvals = new PromptQueue(
      targets.approval,
      (question, id, expiresAt) => ({ ...question, id, expiresAt }),
      queueOptions
    )
  }

  async confirm(question: McpConfirmQuestion): Promise<McpConfirmResult> {
    const outcome = await this.confirmations.ask(question)
    if (outcome === 'timeout') return { outcome: 'timeout' }
    if (outcome === 'noWindow') return { outcome: 'noSession' }
    if (outcome === 'cancelled' || outcome === 'deny') return { outcome: 'denied' }
    return { outcome: 'allowed', trust: outcome.trust }
  }

  answerConfirmation(answer: McpConfirmAnswer): void {
    const accepted = this.confirmations.answer(
      answer.id,
      answer.decision === 'allow' ? { trust: answer.trust } : 'deny'
    )
    if (!accepted) throw new IpcRequestError(MCP_ERROR_CODES.confirmationClosed, 'Not pending')
  }

  /** True when the user allows the client; false on deny, timeout or cancellation. */
  async approve(question: ApprovalQuestion): Promise<boolean> {
    return (await this.approvals.ask(question)) === true
  }

  answerApproval(answer: McpClientApprovalAnswer): void {
    if (!this.approvals.answer(answer.id, answer.allow)) {
      throw new IpcRequestError(MCP_ERROR_CODES.confirmationClosed, 'Not pending')
    }
  }

  /** Denies every pending confirmation and approval (pause, MCP turned off, quit). */
  cancelAll(): void {
    this.confirmations.cancelAll()
    this.approvals.cancelAll()
  }

  /** Denies the pending confirmations of a client (revoked). */
  cancelClient(client: string): void {
    this.confirmations.cancel((question) => question.client === client)
    this.approvals.cancel((question) => question.client === client)
  }

  pending(): McpPendingPrompts {
    const confirmation = this.confirmations.current()
    const approval = this.approvals.current()
    return {
      confirmations: confirmation ? [confirmation] : [],
      approvals: approval ? [approval] : []
    }
  }
}
