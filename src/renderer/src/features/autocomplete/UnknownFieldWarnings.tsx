import { useTranslation } from 'react-i18next'
import type { UnknownField } from '@shared/query/completion'
import { AlertIcon } from '@renderer/components/ui/icons'

interface UnknownFieldWarningsProps {
  id?: string
  warnings: UnknownField[]
  onUseSuggestion: (warning: UnknownField) => void
}

/** Non-blocking notes under a query field: fields that the sampled documents do not have. */
export function UnknownFieldWarnings({
  id,
  warnings,
  onUseSuggestion
}: UnknownFieldWarningsProps): React.JSX.Element | null {
  const { t } = useTranslation('autocomplete')
  if (warnings.length === 0) return null
  return (
    <ul id={id} className="flex flex-col gap-0.5 text-ui-sm text-warning">
      {warnings.map((warning) => (
        <li key={warning.path} className="flex flex-wrap items-center gap-x-1">
          <AlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">{t('warning.unknownField', { field: warning.path })}</span>
          {warning.suggestion !== null && (
            <span className="inline-flex items-center gap-1">
              {t('warning.didYouMean')}
              <button
                type="button"
                className="rounded-chip font-mono text-accent-text hover:underline"
                aria-label={t('warning.useSuggestion', { field: warning.suggestion })}
                title={t('warning.useSuggestion', { field: warning.suggestion })}
                onClick={() => onUseSuggestion(warning)}
              >
                {warning.suggestion}
              </button>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
