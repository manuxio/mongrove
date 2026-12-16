import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpClientApprovalRequest } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { useIsServerMode } from '@renderer/platform/mode'
import { formatCountdown, remainingMs } from '../confirm-logic'
import { PlugIcon } from '../icons'

const TICK_MS = 250

/**
 * Desktop: the first connection of an unknown MCP client asks the user (features/mcp-server.md,
 * "Clients"). Deny has the focus (also Esc); at the deadline main denies and closes it.
 */
export function McpApprovalDialog(): React.JSX.Element | null {
  const serverMode = useIsServerMode()
  const [queue, setQueue] = useState<McpClientApprovalRequest[]>([])

  useEffect(() => {
    if (serverMode) return
    const add = (request: McpClientApprovalRequest): void =>
      setQueue((current) =>
        current.some((item) => item.id === request.id) ? current : [...current, request]
      )
    const offRequest = window.api.mcp.onClientApprovalRequest(add)
    const offClosed = window.api.mcp.onClientApprovalClosed(({ id }) =>
      setQueue((current) => current.filter((item) => item.id !== id))
    )
    window.api.mcp
      .pendingPrompts()
      .then(({ approvals }) => approvals.forEach(add))
      .catch(() => undefined)
    return () => {
      offRequest()
      offClosed()
    }
  }, [serverMode])

  const current = queue[0]
  if (serverMode || !current) return null
  const done = (): void => setQueue((items) => items.filter((item) => item.id !== current.id))
  return <ApprovalRequestDialog key={current.id} request={current} onDone={done} />
}

function ApprovalRequestDialog({
  request,
  onDone
}: {
  request: McpClientApprovalRequest
  onDone: () => void
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const [now, setNow] = useState(() => Date.now())
  const left = remainingMs(request.expiresAt, now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (left <= 0) onDone()
  }, [left, onDone])

  const answer = (allow: boolean): void => {
    onDone()
    window.api.mcp.answerClientApproval({ id: request.id, allow }).catch(() => undefined)
  }

  const client = request.version ? `${request.client} ${request.version}` : request.client

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) answer(false)
      }}
      title={t('approval.title', { client: request.client })}
      closeLabel={t('approval.deny')}
      size="sm"
      layout="custom"
      headerActions={
        <span className="font-mono font-semibold text-warning tabular-nums" aria-hidden="true">
          {formatCountdown(left)}
        </span>
      }
    >
      <DialogBody>
        <div className="flex gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-warning/15 text-warning [&_svg]:size-4.5">
            <PlugIcon />
          </span>
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-fg">
              {t('approval.message', { client, transport: t(`approval.via.${request.transport}`) })}
            </p>
            <p className="text-fg-muted">{t('approval.hint')}</p>
            <p className="text-ui-sm text-fg-muted">
              {t('approval.timeLeft', { time: formatCountdown(left) })}
            </p>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" autoFocus onClick={() => answer(false)}>
          {t('approval.deny')}
        </Button>
        <Button variant="primary" onClick={() => answer(true)}>
          {t('approval.allow')}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
