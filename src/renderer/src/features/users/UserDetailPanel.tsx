import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserSummary } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { UserEditor } from './UserEditor'
import type { UsersTabContext } from './UsersTabView'
import { UsersError } from './UsersError'
import { useLoad } from './use-load'

/** Panel frame shared by the user and role details (right column of mockup 05). */
export function DetailFrame({
  label,
  heading,
  subheading,
  initials,
  closeLabel,
  onClose,
  children
}: {
  /** Accessible name of the panel. */
  label: string
  heading: string
  subheading: string
  initials: string
  closeLabel: string
  onClose: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <aside
      aria-label={label}
      className="flex max-h-full min-h-0 w-[26rem] shrink-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <div className="flex items-start gap-3 border-b border-border px-4 py-3">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-subtle font-semibold text-accent-text"
        >
          {initials}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-mono font-semibold break-all text-fg">{heading}</span>
          <span className="text-ui-sm break-all text-fg-muted">{subheading}</span>
        </div>
        <IconButton size="sm" label={closeLabel} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </aside>
  )
}

/** Up to two upper-case letters of a name (`app_voicelogs` → AV). */
export function initialsOf(name: string): string {
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const letters =
    parts.length > 1 ? `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}` : name.slice(0, 2)
  return letters.toUpperCase()
}

/**
 * The selected user's detail: loads `usersInfo` with privileges and shows the editor
 * (password, mechanisms, roles, custom data) or, while locked, the same read-only.
 */
export function UserDetailPanel({
  context,
  summary,
  onClose,
  onChanged,
  onDropped
}: {
  context: UsersTabContext
  summary: UserSummary
  onClose: () => void
  /** The user changed (the list reloads). */
  onChanged: () => void
  onDropped: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const { connectionId } = context.tab
  const fetchDetails = useCallback(
    () => window.api.users.get({ connectionId, database: summary.db, user: summary.user }),
    [connectionId, summary.db, summary.user]
  )
  const { load, reload } = useLoad(fetchDetails)
  const [version, setVersion] = useState(0)

  return (
    <DetailFrame
      label={t('detail.userLabel', { user: summary.user })}
      heading={summary.user}
      subheading={t('detail.authenticatesOn', { db: summary.db })}
      initials={initialsOf(summary.user)}
      closeLabel={t('detail.close')}
      onClose={onClose}
    >
      {load.state === 'error' ? (
        <div className="flex flex-col gap-3 p-4">
          <UsersError error={load.error} />
          <Button onClick={() => void reload()}>{t('state.retry')}</Button>
        </div>
      ) : load.state === 'loading' && load.previous === null ? (
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('detail.loading')} />
      ) : (
        <UserEditor
          key={version}
          context={context}
          details={load.state === 'ready' ? load.data : (load.previous ?? summaryDetails(summary))}
          onSaved={() => {
            onChanged()
            void reload().then(() => setVersion((v) => v + 1))
          }}
          onDropped={onDropped}
        />
      )}
    </DetailFrame>
  )
}

/** Never used in practice (the previous details exist while reloading); keeps types total. */
function summaryDetails(summary: UserSummary): Parameters<typeof UserEditor>[0]['details'] {
  return {
    ...summary,
    authenticationRestrictions: [],
    inheritedRoles: [],
    inheritedPrivileges: []
  }
}
