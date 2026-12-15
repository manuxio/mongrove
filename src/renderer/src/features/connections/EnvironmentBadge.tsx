import { useTranslation } from 'react-i18next'
import type { Environment } from '@shared/types/connection'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'

const TONES: Record<Exclude<Environment, 'none'>, BadgeTone> = {
  production: 'danger',
  test: 'warning',
  development: 'success'
}

export interface EnvironmentBadgeProps {
  environment: Environment
}

/** Short environment label (PROD / TEST / DEV); renders nothing for `none`. */
export function EnvironmentBadge({ environment }: EnvironmentBadgeProps): React.JSX.Element | null {
  const { t } = useTranslation('connections')
  if (environment === 'none') return null
  return (
    <Badge tone={TONES[environment]} strong title={t(`environment.long.${environment}`)}>
      {t(`environment.short.${environment}`)}
    </Badge>
  )
}
