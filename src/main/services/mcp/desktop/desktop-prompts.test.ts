import { describe, expect, it } from 'vitest'
import type { McpClientApprovalRequest, McpConfirmRequest } from '@shared/types/mcp'
import type { McpConfirmQuestion } from '../types'
import { DesktopPrompts } from './desktop-prompts'
import type { PromptTarget } from './prompt-queue'

function question(client = 'Claude Code'): McpConfirmQuestion {
  return {
    client,
    tool: 'update_documents',
    connectionId: 'c1',
    connectionName: 'Staging',
    environment: 'test',
    color: null,
    database: 'shop',
    collection: 'orders',
    operation: 'db.orders.updateMany({}, { $set: { a: 1 } })',
    affected: 3,
    warning: null,
    samples: [],
    reason: null,
    canTrust: true
  }
}

class FakeTarget<R> implements PromptTarget<R> {
  shown: R[] = []
  closedIds: string[] = []
  available = true
  show(request: R): boolean {
    if (!this.available) return false
    this.shown.push(request)
    return true
  }
  closed(id: string): void {
    this.closedIds.push(id)
  }
}

function setup(timeoutMs = 60_000): {
  prompts: DesktopPrompts
  confirm: FakeTarget<McpConfirmRequest>
  approval: FakeTarget<McpClientApprovalRequest>
} {
  const confirm = new FakeTarget<McpConfirmRequest>()
  const approval = new FakeTarget<McpClientApprovalRequest>()
  return { prompts: new DesktopPrompts({ confirm, approval }, { timeoutMs }), confirm, approval }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('DesktopPrompts', () => {
  it('allows once, with trust, when the user allows', async () => {
    const { prompts, confirm } = setup()
    const result = prompts.confirm(question())
    const shown = confirm.shown[0]
    expect(shown).toMatchObject({ tool: 'update_documents', affected: 3 })
    expect(Date.parse(shown?.expiresAt ?? '')).toBeGreaterThan(Date.now())
    expect(prompts.pending().confirmations).toHaveLength(1)
    prompts.answerConfirmation({ id: shown?.id ?? '', decision: 'allow', trust: true })
    expect(await result).toEqual({ outcome: 'allowed', trust: true })
    expect(confirm.closedIds).toEqual([shown?.id])
    expect(prompts.pending().confirmations).toEqual([])
  })

  it('denies on Deny, on timeout, without a window and when cancelled', async () => {
    const denied = setup()
    const first = denied.prompts.confirm(question())
    denied.prompts.answerConfirmation({
      id: denied.confirm.shown[0]?.id ?? '',
      decision: 'deny',
      trust: false
    })
    expect(await first).toEqual({ outcome: 'denied' })

    const slow = setup(30)
    expect(await slow.prompts.confirm(question())).toEqual({ outcome: 'timeout' })
    expect(slow.confirm.closedIds).toHaveLength(1)

    const noWindow = setup()
    noWindow.confirm.available = false
    expect(await noWindow.prompts.confirm(question())).toEqual({ outcome: 'noSession' })

    const cancelled = setup()
    const pending = cancelled.prompts.confirm(question())
    cancelled.prompts.cancelAll()
    expect(await pending).toEqual({ outcome: 'denied' })
  })

  it('queues requests and shows the next one after an answer', async () => {
    const { prompts, confirm } = setup()
    const a = prompts.confirm(question('A'))
    const b = prompts.confirm(question('B'))
    expect(confirm.shown.map((r) => r.client)).toEqual(['A'])
    prompts.answerConfirmation({ id: confirm.shown[0]?.id ?? '', decision: 'deny', trust: false })
    await tick()
    expect(confirm.shown.map((r) => r.client)).toEqual(['A', 'B'])
    // An answer to a request that is no longer shown is refused.
    expect(() =>
      prompts.answerConfirmation({
        id: confirm.shown[0]?.id ?? '',
        decision: 'allow',
        trust: false
      })
    ).toThrow()
    prompts.answerConfirmation({ id: confirm.shown[1]?.id ?? '', decision: 'allow', trust: false })
    expect(await a).toEqual({ outcome: 'denied' })
    expect(await b).toEqual({ outcome: 'allowed', trust: false })
  })

  it('asks for new clients and cancels the requests of a revoked one', async () => {
    const { prompts, approval, confirm } = setup()
    const asked = prompts.approve({ client: 'Cursor', version: '1.0', transport: 'stdio' })
    const request = approval.shown[0]
    expect(request).toMatchObject({ client: 'Cursor', transport: 'stdio' })
    expect(prompts.pending().approvals).toHaveLength(1)
    prompts.answerApproval({ id: request?.id ?? '', allow: true })
    expect(await asked).toBe(true)

    const denied = prompts.approve({ client: 'Other', version: null, transport: 'http' })
    prompts.answerApproval({ id: approval.shown[1]?.id ?? '', allow: false })
    expect(await denied).toBe(false)
    expect(() => prompts.answerApproval({ id: 'nope', allow: true })).toThrow()

    const write = prompts.confirm(question('Cursor'))
    expect(confirm.shown).toHaveLength(1)
    prompts.cancelClient('Cursor')
    expect(await write).toEqual({ outcome: 'denied' })
  })
})
