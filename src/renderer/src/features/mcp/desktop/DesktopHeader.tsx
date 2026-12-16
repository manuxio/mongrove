import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpDesktopStatus } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Switch } from '@renderer/components/ui/Switch'
import { useErrorText } from '../../connections/error-text'
import { useMcpDesktopStore } from './desktop-store'

/** The running state as one line: "Running · 127.0.0.1:27097 · 2 clients", "Off", … */
function useStateText(): (status: McpDesktopStatus) => string {
  const { t } = useTranslation('mcp')
  return (status) => {
    if (status.state === 'off') return t('desktop.state.off')
    if (status.state === 'error') {
      return status.error === 'portInUse'
        ? t('desktop.state.portInUse', { port: status.port })
        : t('desktop.state.failed')
    }
    const address = `127.0.0.1:${status.port}`
    return status.paused
      ? t('desktop.state.paused', { address, count: status.connected.length })
      : t('desktop.state.running', { address, count: status.connected.length })
  }
}

/** Title, on/off switch, running state and "Pause all calls" (mockup 17). */
export function DesktopHeader({ status }: { status: McpDesktopStatus }): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const stateText = useStateText()
  const update = useMcpDesktopStore((state) => state.update)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const run = async (change: Parameters<typeof update>[0]): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await update(change)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const tone =
    status.state === 'running' ? (status.paused ? 'text-warning' : 'text-success') : 'text-fg-muted'

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="text-title font-semibold text-fg">{t('desktop.title')}</h3>
        <Switch
          checked={status.enabled}
          disabled={busy}
          onCheckedChange={(enabled) => void run({ enabled })}
          label={t('desktop.enabled')}
        />
        <span role="status" className={`min-w-0 flex-1 font-mono text-ui-sm ${tone}`}>
          {stateText(status)}
        </span>
        {status.enabled && (
          <Button
            variant={status.paused ? 'primary' : 'secondary'}
            disabled={busy}
            aria-pressed={status.paused}
            onClick={() => void run({ paused: !status.paused })}
          >
            {status.paused ? t('desktop.resume') : t('desktop.pause')}
          </Button>
        )}
      </div>
      <p className="text-fg-muted">{t('desktop.description')}</p>
      {status.paused && (
        <InlineStatus tone="neutral" role="status">
          {t('desktop.pausedHint')}
        </InlineStatus>
      )}
      {status.state === 'error' && (
        <InlineStatus tone="danger" role="alert">
          {status.error === 'portInUse' ? t('desktop.portInUseHint') : t('desktop.failedHint')}
        </InlineStatus>
      )}
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('desktop.saveError', { error: errorText(error) })}
        </InlineStatus>
      )}
    </div>
  )
}
