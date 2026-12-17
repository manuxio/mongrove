import { useEffect, useId } from 'react'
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
 * automatically" (features/update-check.md), as a card. Desktop only: the caller hides it in
 * server mode.
 */
export function UpdateCheckPanel({ className }: { className?: string }): React.JSX.Element {
  const { t } = useTranslation(['updates', 'layout'])
  const { formatDateTime } = useFormat()
  const headingId = useId()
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
  // An administrator turned the check off for the machine: nothing can be checked.
  const locked = status?.disabledByPolicy === true

  return (
    <section
      aria-labelledby={headingId}
      className={`flex flex-col gap-2 rounded-panel border border-border bg-surface-muted px-4 py-3 ${className ?? ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={headingId} className="m-0 text-ui-sm font-semibold text-fg-muted">
          {t('check.title')}
        </h4>
        <Button
          size="sm"
          onClick={() => void check()}
          disabled={checking || status === null || locked}
        >
          {t('check.button')}
        </Button>
      </div>
      {status && (
        <div className="flex flex-col gap-0.5">
          <InlineStatus tone={locked ? 'neutral' : tone(status)} role="status">
            {locked ? t('check.disabledByPolicy') : message(status)}
          </InlineStatus>
          {release && (
            <div className="flex flex-wrap items-center gap-x-3 pl-5">
              <Button size="sm" variant="link" onClick={() => setNotesOpen(true)}>
                {t('notice.whatsNew')}
              </Button>
              <a
                href={downloadUrl(release)}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-chip px-1.5 text-ui-sm font-medium text-accent-text hover:underline"
              >
                {t('notice.download')}
              </a>
            </div>
          )}
          {status.lastCheckAt !== null && status.state !== 'checking' && !locked && (
            <span className="pl-5 text-ui-sm text-fg-muted">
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
        <div className="mt-1 border-t border-border pt-3">
          <Switch
            checked={automatic && !locked}
            disabled={locked}
            onCheckedChange={(checked) => update({ updates: { checkAutomatically: checked } })}
            label={t('check.automatic')}
            description={locked ? t('check.lockedHint') : t('check.automaticHint')}
          />
        </div>
      )}
    </section>
  )
}
