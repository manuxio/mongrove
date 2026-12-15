import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminGroup, KnownUser } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon, InfoIcon } from '@renderer/components/ui/icons'
import { SearchField } from '@renderer/components/ui/SearchField'
import { groupSavingKey, useAdminStore } from './store'

/** At most this many users are offered at once when adding members. */
const MAX_CANDIDATES = 8

interface MemberRow {
  sub: string
  user: KnownUser | undefined
  local: boolean
  signIn: boolean
}

/** One group: its details, actions and members (local ones editable, sign-in ones not). */
export function GroupDetails({
  group,
  onEdit,
  onCreate,
  onDeleted
}: {
  group: AdminGroup
  onEdit: () => void
  onCreate: () => void
  onDeleted: () => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const titleId = useId()
  const users = useAdminStore((state) => state.users)
  const deleteGroup = useAdminStore((state) => state.deleteGroup)
  const [deleting, setDeleting] = useState(false)
  const name = group.name || group.id

  const members = useMemo<MemberRow[]>(() => {
    const byId = new Map(users.map((u) => [u.sub, u]))
    const local = new Set(group.members)
    const signIn = new Set(group.signInMembers)
    return [...new Set([...group.members, ...group.signInMembers])]
      .map((sub) => ({ sub, user: byId.get(sub), local: local.has(sub), signIn: signIn.has(sub) }))
      .sort((a, b) => (a.user?.name || a.sub).localeCompare(b.user?.name || b.sub))
  }, [group, users])

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-5 px-5 py-4">
      <header className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={titleId}
              className={`min-w-0 truncate text-title font-semibold ${group.managed ? '' : 'font-mono'}`}
            >
              {name}
            </h3>
            {group.isAdminGroup && (
              <Badge tone="accent" title={t('source.adminGroupHint')}>
                {t('source.adminGroup')}
              </Badge>
            )}
            {(!group.managed || group.signInMembers.length > 0) && (
              <Badge title={t('source.signInHint')}>{t('source.signIn')}</Badge>
            )}
          </div>
          {group.managed && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ui-sm">
              <dt className="text-fg-muted">{t('groups.id')}</dt>
              <dd className="font-mono break-all select-text">{group.id}</dd>
              <dt className="text-fg-muted">{t('groups.description')}</dt>
              <dd className={group.description ? 'select-text' : 'text-fg-muted'}>
                {group.description || t('groups.noDescription')}
              </dd>
            </dl>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {group.managed ? (
            <>
              <Button variant="danger-ghost" onClick={() => setDeleting(true)}>
                {t('groups.delete')}
              </Button>
              <Button onClick={onEdit}>{t('groups.edit')}</Button>
            </>
          ) : (
            <Button
              variant="primary"
              onClick={onCreate}
              aria-label={t('groups.createLabel', { id: group.id })}
            >
              {t('groups.create')}
            </Button>
          )}
        </div>
      </header>

      {!group.managed && (
        <p className="flex items-start gap-2 rounded-panel border border-border bg-surface-muted px-3 py-2 text-fg-muted">
          <InfoIcon className="mt-0.5 size-4 shrink-0" />
          {t('groups.notManaged')}
        </p>
      )}

      <MemberList group={group} members={members} />
      {group.managed && <AddMember group={group} users={users} />}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('groups.deleteTitle')}
        message={t('groups.deleteMessage', { name, count: group.members.length })}
        confirmLabel={t('groups.deleteConfirm')}
        danger
        onConfirm={async () => {
          await deleteGroup(group.id)
          onDeleted()
        }}
      />
    </section>
  )
}

function MemberList({
  group,
  members
}: {
  group: AdminGroup
  members: MemberRow[]
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const setGroupMembers = useAdminStore((state) => state.setGroupMembers)
  const saving = useAdminStore((state) => state.saving[groupSavingKey(group.id)] === true)

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h4 id={id} className="font-semibold">
        {t('groups.membersTitle')}
      </h4>
      {members.length === 0 ? (
        <p className="rounded-panel border border-border px-3 py-4 text-center text-fg-muted">
          {t('groups.noMembers')}
        </p>
      ) : (
        <ul className="flex flex-col rounded-panel border border-border">
          {members.map((member) => {
            const display = member.user?.name || member.sub
            return (
              <li
                key={member.sub}
                className="flex min-h-control items-center gap-3 border-b border-border px-3 py-1.5 last:border-b-0"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{display}</span>
                  <span className="truncate font-mono text-ui-sm text-fg-muted select-text">
                    {member.sub}
                  </span>
                </span>
                {member.user?.isAdmin && <Badge tone="accent">{t('adminLabel')}</Badge>}
                {member.signIn && (
                  <Badge title={t('source.signInHint')}>{t('source.signIn')}</Badge>
                )}
                {member.local ? (
                  <IconButton
                    size="sm"
                    label={t('groups.removeMember', { name: display })}
                    disabled={saving}
                    onClick={() =>
                      void setGroupMembers(
                        group.id,
                        group.members.filter((sub) => sub !== member.sub)
                      )
                    }
                  >
                    <CloseIcon />
                  </IconButton>
                ) : (
                  // Keeps the badges aligned with the rows that have a remove button.
                  <span aria-hidden="true" className="size-control-sm shrink-0" />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {group.signInMembers.length > 0 && (
        <p className="text-ui-sm text-fg-muted">{t('groups.signInReadOnly')}</p>
      )}
    </section>
  )
}

function AddMember({ group, users }: { group: AdminGroup; users: KnownUser[] }): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const setGroupMembers = useAdminStore((state) => state.setGroupMembers)
  const saving = useAdminStore((state) => state.saving[groupSavingKey(group.id)] === true)
  const [query, setQuery] = useState('')

  const available = users.filter((u) => !group.members.includes(u.sub))
  const q = query.trim().toLowerCase()
  const candidates = available
    .filter((u) => !q || [u.sub, u.name, u.email ?? ''].some((v) => v.toLowerCase().includes(q)))
    .slice(0, MAX_CANDIDATES)

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h4 id={id} className="font-semibold">
        {t('groups.addMember')}
      </h4>
      {available.length === 0 ? (
        <p className="text-fg-muted">{t('groups.addMemberEmpty')}</p>
      ) : (
        <>
          <div className="max-w-sm">
            <SearchField
              label={t('groups.addMemberSearch')}
              placeholder={t('groups.addMemberSearch')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {candidates.length === 0 ? (
            <p className="text-fg-muted">{t('groups.addMemberNoMatches')}</p>
          ) : (
            <ul className="flex flex-col rounded-panel border border-border">
              {candidates.map((user) => {
                const display = user.name || user.sub
                return (
                  <li
                    key={user.sub}
                    className="flex min-h-control items-center gap-3 border-b border-border px-3 py-1.5 last:border-b-0"
                  >
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="truncate font-medium">{display}</span>
                      <span className="truncate font-mono text-ui-sm text-fg-muted">
                        {user.sub}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      disabled={saving}
                      aria-label={t('groups.addLabel', { name: display })}
                      onClick={() => {
                        setQuery('')
                        void setGroupMembers(group.id, [...group.members, user.sub])
                      }}
                    >
                      {t('groups.add')}
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
