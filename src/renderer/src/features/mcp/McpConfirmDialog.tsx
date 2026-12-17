import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpConfirmDecision, McpConfirmRequest } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { AlertIcon } from '@renderer/components/ui/icons'
import { useIsServerMode } from '@renderer/platform/mode'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { Checkbox } from './Checkbox'
import {
  confirmAccentColor,
  countdownFraction,
  formatCountdown,
  remainingMs
} from './confirm-logic'
import { useMcpConfirmStore } from './confirm-store'
import { ChevronRightIcon, PlugIcon } from './icons'

const TICK_MS = 250

/**
 * Write confirmation for MCP clients (features/mcp-server.md; desktop: the focused window,
 * server mode: the most recently active tab): listens for
 * `mcp:confirmRequest`, queues the requests and shows the first one with a countdown. Deny
 * has the focus and is what Esc and the close button do; Enter never allows.
 */
export function McpConfirmDialog(): React.JSX.Element | null {
  const serverMode = useIsServerMode()
  const { queue, add, remove } = useMcpConfirmStore()

  useEffect(() => {
    const offRequest = window.api.mcp.onConfirmRequest(add)
    const offClosed = window.api.mcp.onConfirmClosed(({ id }) => remove(id))
    // Desktop: a window opened to show a confirmation asks for it once its page is ready.
    if (!serverMode) {
      window.api.mcp
        .pendingPrompts()
        .then(({ confirmations }) => confirmations.forEach(add))
        .catch(() => undefined)
    }
    return () => {
      offRequest()
      offClosed()
    }
  }, [serverMode, add, remove])

  const current = queue[0]
  if (!current) return null
  return (
    <ConfirmRequestDialog key={current.id} request={current} onDone={() => remove(current.id)} />
  )
}

function ConfirmRequestDialog({
  request,
  onDone
}: {
  request: McpConfirmRequest
  onDone: () => void
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const [now, setNow] = useState(() => Date.now())
  const [trust, setTrust] = useState(false)
  const [showSamples, setShowSamples] = useState(false)
  const left = remainingMs(request.expiresAt, now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    // The server denies at the deadline and says so; drop it here too.
    if (left <= 0) onDone()
  }, [left, onDone])

  const answer = (decision: McpConfirmDecision): void => {
    onDone()
    window.api.mcp
      .answerConfirmation({ id: request.id, decision, trust: decision === 'allow' && trust })
      .catch(() => undefined)
  }

  const accent = confirmAccentColor(request)
  const countdown = formatCountdown(left)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) answer('deny')
      }}
      title={t('confirm.title', { client: request.client })}
      closeLabel={t('confirm.deny')}
      size="md"
      layout="custom"
      headerActions={
        <div className="flex flex-col items-end leading-tight" aria-hidden="true">
          <span
            className="font-mono text-title font-semibold tabular-nums"
            style={{ color: accent }}
          >
            {countdown}
          </span>
          <span className="text-ui-sm text-fg-muted">{t('confirm.thenDenied')}</span>
        </div>
      }
    >
      <div
        role="progressbar"
        aria-label={t('confirm.timeLeft', { time: countdown })}
        aria-valuemin={0}
        aria-valuemax={60}
        aria-valuenow={Math.ceil(left / 1000)}
        className="h-1 w-full shrink-0 bg-surface-muted"
      >
        <div
          className="h-full transition-[width] duration-200 ease-linear"
          style={{ width: `${countdownFraction(left) * 100}%`, backgroundColor: accent }}
        />
      </div>
      <DialogBody>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-control [&_svg]:size-4.5"
              style={{ color: accent, backgroundColor: `${accent}26` }}
            >
              <PlugIcon />
            </span>
            <p className="min-w-0 text-fg-muted" title={t('confirm.clientReported')}>
              {t('confirm.subtitle')} <code className="font-mono text-fg">{request.tool}</code>
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <EnvironmentBadge environment={request.environment} />
            <span className="truncate text-fg">{request.connectionName}</span>
            <ChevronRightIcon className="size-3.5 shrink-0 text-fg-muted" />
            <span className="truncate font-mono text-fg">{request.database}</span>
            <ChevronRightIcon className="size-3.5 shrink-0 text-fg-muted" />
            <span className="truncate font-mono font-semibold text-fg">{request.collection}</span>
          </div>
          {request.warning?.kind === 'ttlIndex' && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-danger"
            >
              <AlertIcon className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {t('confirm.ttlWarning', { seconds: request.warning.expireAfterSeconds })}
              </span>
            </div>
          )}
          <CodeBlock label={t('confirm.operation')}>{request.operation}</CodeBlock>
          {request.affected !== null && (
            <div className="flex flex-wrap items-center gap-2 rounded-control border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
              <AlertIcon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {request.warning?.kind === 'ttlIndex'
                  ? t('confirm.expiring', { count: request.affected })
                  : request.tool === 'insert_documents'
                    ? t('confirm.inserted', { count: request.affected })
                    : t('confirm.affected', { count: request.affected })}
              </span>
              {request.samples.length > 0 && (
                <Button
                  variant="link"
                  size="sm"
                  aria-expanded={showSamples}
                  onClick={() => setShowSamples((value) => !value)}
                >
                  {showSamples
                    ? t('confirm.hideSamples')
                    : t('confirm.showSamples', { count: request.samples.length })}
                </Button>
              )}
            </div>
          )}
          {showSamples &&
            request.samples.map((sample, index) => (
              <CodeBlock key={index} label={t('confirm.sample', { index: index + 1 })}>
                {sample}
              </CodeBlock>
            ))}
          {request.reason && (
            <p className="break-words text-fg-muted">
              {t('confirm.reason', { reason: request.reason })}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter
        start={
          request.canTrust ? (
            <Checkbox checked={trust} onChange={setTrust} label={t('confirm.trust')} />
          ) : undefined
        }
      >
        {/* Deny has the focus: Enter or Space on it denies; nothing allows by default. */}
        <Button variant="secondary" autoFocus onClick={() => answer('deny')}>
          {t('confirm.deny')}
        </Button>
        <Button variant="primary" onClick={() => answer('allow')}>
          {t('confirm.allow')}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
