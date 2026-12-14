import { useTranslation } from 'react-i18next'
import { readableTextColor } from '@shared/connections/color'
import { connectionHostSummary } from '@shared/connections/label'
import { renderWarningText } from '@shared/connections/warning-text'
import type { AppearanceConfig, ConnectionConfig } from '@shared/types/connection'

/** Bar colour when the connection has no colour of its own (neutral grey). */
export const FALLBACK_BAR_COLOR = '#57606a'

export interface WarningBarPreviewProps {
  config: ConnectionConfig
  appearance: AppearanceConfig
}

/** Live preview of the warning bar (§13) with sample values for the variables. */
export function WarningBarPreview({
  config,
  appearance
}: WarningBarPreviewProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const background = appearance.color ?? FALLBACK_BAR_COLOR
  const vars = {
    connection: config.name,
    host: connectionHostSummary(config),
    database: t('safety.sampleDatabase'),
    user: config.auth.username ?? '',
    mode: appearance.readOnlyByDefault
      ? t('warningBar.mode.readOnly')
      : t('warningBar.mode.editing')
  }
  const title = renderWarningText(appearance.warningBar.title, vars)
  const message = renderWarningText(appearance.warningBar.message, vars)

  return (
    <div
      aria-label={t('safety.previewLabel')}
      role="group"
      style={{ backgroundColor: background, color: readableTextColor(background) }}
      className="flex min-w-0 items-center gap-3 rounded-md px-3 py-2"
    >
      <svg
        width="1em"
        height="1em"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className="shrink-0"
      >
        <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17h.01" />
      </svg>
      {title && <span className="shrink-0 font-bold tracking-wider uppercase">{title}</span>}
      <span className="min-w-0 truncate" title={message}>
        {message}
      </span>
    </div>
  )
}
