import { useTranslation } from 'react-i18next'
import { warningBarColors } from '@shared/connections/warning-bar-color'
import { connectionHostSummary } from '@shared/connections/label'
import { renderWarningText } from '@shared/connections/warning-text'
import type { AppearanceConfig, ConnectionConfig } from '@shared/types/connection'

export interface WarningBarPreviewProps {
  config: ConnectionConfig
  appearance: AppearanceConfig
}

export interface WarningBarSample {
  background: string
  foreground: string
  title: string
  message: string
}

/** The bar's colours and texts with sample values for the variables. */
export function useWarningBarSample(
  config: ConnectionConfig,
  appearance: AppearanceConfig
): WarningBarSample {
  const { t } = useTranslation('connections')
  const vars = {
    connection: config.name,
    host: connectionHostSummary(config),
    database: t('safety.sampleDatabase'),
    user: config.auth.username ?? '',
    mode: appearance.readOnlyByDefault
      ? t('warningBar.mode.readOnly')
      : t('warningBar.mode.editing')
  }
  return {
    ...warningBarColors(appearance),
    title: renderWarningText(appearance.warningBar.title, vars),
    message: renderWarningText(appearance.warningBar.message, vars)
  }
}

/** Live preview of the warning bar (§13) with sample values for the variables. */
export function WarningBarPreview({
  config,
  appearance
}: WarningBarPreviewProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { background, foreground, title, message } = useWarningBarSample(config, appearance)

  return (
    <div
      aria-label={t('safety.previewLabel')}
      role="group"
      style={{ backgroundColor: background, color: foreground }}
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
