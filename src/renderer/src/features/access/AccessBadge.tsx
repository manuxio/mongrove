import { useTranslation } from 'react-i18next'
import type { AccessLevel } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'

/** "Read only" (neutral) or "Read & write" (accent) next to a connection (server mode). */
export function AccessBadge({ level }: { level: AccessLevel | null }): React.JSX.Element | null {
  const { t } = useTranslation('connections')
  if (!level) return null
  const label = t(`access.${level}`)
  return (
    <Badge tone={level === 'read' ? 'neutral' : 'accent'} title={t(`access.${level}Hint`)}>
      {label}
    </Badge>
  )
}
