import { useTranslation } from 'react-i18next'
import type { GroupSource, UserGroupRef } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'

/** The tooltip key of a membership's sources. */
export function sourceHintKey(sources: readonly GroupSource[]): string {
  const local = sources.includes('local')
  const signIn = sources.includes('signIn')
  if (local && signIn) return 'source.bothHint'
  return signIn ? 'source.signInHint' : 'source.localHint'
}

/**
 * A user's groups as badges: groups added in Mongrove in the accent tone, groups only from
 * sign-in in the neutral tone; the tooltip says where each comes from.
 */
export function GroupBadges({ groups }: { groups: readonly UserGroupRef[] }): React.JSX.Element {
  const { t } = useTranslation('admin')
  if (groups.length === 0) {
    return <span className="text-fg-muted">{t('users.noGroups')}</span>
  }
  return (
    <span className="flex flex-wrap gap-1">
      {groups.map((group) => (
        <Badge
          key={group.id}
          tone={group.sources.includes('local') ? 'accent' : 'neutral'}
          title={t(sourceHintKey(group.sources))}
        >
          {group.id}
        </Badge>
      ))}
    </span>
  )
}
