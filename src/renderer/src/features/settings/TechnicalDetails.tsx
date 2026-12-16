import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppInfo } from '@shared/types/settings'
import { Button } from '../../components/ui/Button'
import { copyText } from '../../lib/clipboard'

const KNOWN_PLATFORMS = ['win32', 'darwin', 'linux', 'web'] as const

/** How long "Copied" stays on the button. */
const COPIED_MS = 2000

interface Row {
  label: string
  value: string
}

/**
 * Settings › About: version, platform and runtime versions in a compact block, with a Copy
 * button for bug reports. Electron, Chrome and Node.js are names, not translated.
 */
export function TechnicalDetails({
  info
}: {
  /** undefined while loading, null when unavailable. */
  info: AppInfo | null | undefined
}): React.JSX.Element {
  const { t } = useTranslation(['settings', 'layout'])
  const headingId = useId()
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)

  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const rows = info ? detailRows(info, t) : []
  const copy = (): void => {
    const text = rows.map((row) => `${row.label}: ${row.value}`).join('\n')
    copyText(text).then(
      () => setCopied('ok'),
      () => setCopied('failed')
    )
  }

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-panel border border-border bg-surface-muted px-4 py-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 id={headingId} className="m-0 text-ui-sm font-semibold text-fg-muted">
          {t('about.details.title')}
        </h4>
        <Button size="sm" variant="ghost" onClick={copy} disabled={rows.length === 0}>
          {copied === 'ok' ? t('about.details.copied') : t('about.details.copy')}
        </Button>
      </div>
      {rows.length > 0 ? (
        <dl className="m-0 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-6 gap-y-1 text-ui-sm">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-fg-muted">{row.label}</dt>
              <dd className="m-0 font-mono break-all select-text">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="m-0 text-ui-sm text-fg-muted">
          {info === undefined ? t('about.loading') : t('about.unavailable')}
        </p>
      )}
      <span role="status" className="sr-only">
        {copied === 'ok'
          ? t('about.details.copiedAnnouncement')
          : copied === 'failed'
            ? t('about.details.copyFailed')
            : ''}
      </span>
    </section>
  )
}

type Translate = ReturnType<typeof useTranslation>['t']

function detailRows(info: AppInfo, t: Translate): Row[] {
  const known = KNOWN_PLATFORMS.find((p) => p === info.platform)
  const os = known ? t(`about.platforms.${known}`) : info.platform
  const rows: Row[] = [
    { label: t('layout:appName'), value: info.version },
    {
      label: t('about.platform'),
      value: info.runtime
        ? t('about.details.platformValue', {
            os,
            version: info.runtime.osVersion,
            arch: info.runtime.arch
          })
        : os
    }
  ]
  if (info.runtime) {
    rows.push(
      { label: 'Electron', value: info.runtime.electron },
      { label: 'Chrome', value: info.runtime.chrome },
      { label: 'Node.js', value: info.runtime.node }
    )
  }
  return rows
}
