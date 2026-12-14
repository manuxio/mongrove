import { useTranslation } from 'react-i18next'
import type { Environment } from '@shared/types/connection'

const STYLES: Record<Exclude<Environment, 'none'>, string> = {
  production: 'bg-danger/15 text-danger',
  test: 'bg-warning/15 text-warning',
  development: 'bg-success/15 text-success'
}

export interface EnvironmentBadgeProps {
  environment: Environment
  className?: string
}

/** Short environment label (PROD / TEST / DEV); renders nothing for `none`. */
export function EnvironmentBadge({
  environment,
  className = ''
}: EnvironmentBadgeProps): React.JSX.Element | null {
  const { t } = useTranslation('connections')
  if (environment === 'none') return null
  return (
    <span
      title={t(`environment.long.${environment}`)}
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-ui-sm font-bold tracking-wide whitespace-nowrap uppercase ${STYLES[environment]} ${className}`}
    >
      {t(`environment.short.${environment}`)}
    </span>
  )
}
