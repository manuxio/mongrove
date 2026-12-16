import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { UpdateStatus } from '@shared/types/updates'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus, type InlineStatusTone } from '@renderer/components/ui/InlineStatus'
import { Switch } from '@renderer/components/ui/Switch'
import { useFormat } from '@renderer/lib/i18n'
import { useSettingsStore } from '../settings/settings-store'
import { downloadUrl, useUpdatesStore } from './updates-store'

function tone(status: UpdateStatus): InlineStatusTone {
  switch (status.state) {
    case 'checking':
      return 'busy'
    case 'upToDate':
      return 'success'
    case 'failed':
      return 'warning'
    default:
      return 'neutral'
  }
}

/**
 * Settings › About: the update check state, "Check for updates" and "Check for updates
 * automatically" (features/update-check.md). Desktop only: the caller hides it in server mode.
 */
export function UpdateCheckPanel(): React.JSX.Element {
  const { t } = useTranslation(['updates', 'layout'])
  const { formatDateTime } = useFormat()
  const status = useUpdatesStore((state) => state.status)
  const check = useUpdatesStore((state) => state.check)
  const setNotesOpen = useUpdatesStore((state) => state.setNotesOpen)
  const automatic = useSettingsStore((state) => state.settings?.updates.checkAutomatically)
  const update = useSettingsStore((state) => state.update)

  useEffect(() => {
    useUpdatesStore.getState().init()
  }, [])

  const app = t('layout:appName')
  const message = (current: UpdateStatus): string => {
    switch (current.state) {
      case 'checking':
        return t('check.checking')
      case 'upToDate':
        return t('check.upToDate', { app })
      case 'available':
        return t('check.available', { app, version: current.release?.version ?? '' })
      case 'failed':
        return current.failure === 'network' ? t('check.failedNetwork') : t('check.failedResponse')
      default:
        return t('check.idle')
    }
  }
  const release = status?.release ?? null
  const checking = status?.state === 'checking'

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-2">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" onClick={() => void check()} disabled={checking || status === null}>
          {t('check.button')}
        </Button>
        {release && (
          <>
            <Button size="sm" variant="link" onClick={() => setNotesOpen(true)}>
              {t('notice.whatsNew')}
            </Button>
            <a
              href={downloadUrl(release)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-control px-1.5 font-medium text-accent-text hover:underline"
            >
              {t('notice.download')}
            </a>
          </>
        )}
      </div>
      {status && (
        <div className="flex flex-col items-center gap-0.5 text-center">
          <InlineStatus tone={tone(status)} role="status">
            {message(status)}
          </InlineStatus>
          {status.lastCheckAt !== null && status.state !== 'checking' && (
            <span className="text-ui-sm text-fg-muted">
              {t('check.lastChecked', {
                when: formatDateTime(new Date(status.lastCheckAt), {
                  dateStyle: 'medium',
                  timeStyle: 'short'
                })
              })}
            </span>
          )}
        </div>
      )}
      {automatic !== undefined && (
        <div className="mt-1 text-left">
          <Switch
            checked={automatic}
            onCheckedChange={(checked) => update({ updates: { checkAutomatically: checked } })}
            label={t('check.automatic')}
            description={t('check.automaticHint')}
          />
        </div>
      )}
    </div>
  )
}
