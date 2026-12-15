import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminGroup } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, SpinnerIcon, UsersIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SearchField } from '@renderer/components/ui/SearchField'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { cx } from '@renderer/components/ui/cx'
import { useErrorText } from '../connections/error-text'
import { GroupDetails } from './GroupDetails'
import { GroupDialog, type GroupDialogTarget } from './GroupDialog'
import { groupMatches, memberCount, sortGroups } from './matrix'
import { useAdminStore } from './store'

/**
 * Administration › Groups: the groups (created here or seen at sign-in) on the left, the
 * selected group with its members on the right.
 */
export function GroupsSection(): React.JSX.Element {
  const { t, i18n } = useTranslation('admin')
  const errorText = useErrorText()
  const { groups, status, loadError, changeError, load, clearChangeError } = useAdminStore()
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<GroupDialogTarget | null>(null)

  useEffect(() => {
    void load()
    return window.api.admin.onAccessChanged(() => void load())
  }, [load])

  const locale = i18n.resolvedLanguage ?? i18n.language
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase()
    const sorted = sortGroups(groups, locale)
    return query ? sorted.filter((g) => groupMatches(g, query)) : sorted
  }, [groups, locale, search])
  const selected =
    visible.find((g) => g.id === selectedId) ?? (selectedId === null ? visible[0] : undefined)

  let content: React.JSX.Element
  if (status === 'loading' || status === 'idle') {
    content = <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('groups.loading')} />
  } else if (status === 'error') {
    content = (
      <EmptyState
        icon={<AlertIcon />}
        tone="danger"
        title={t('loadError')}
        message={errorText(loadError)}
      >
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </EmptyState>
    )
  } else if (groups.length === 0) {
    content = (
      <EmptyState
        icon={<UsersIcon />}
        title={t('groups.emptyTitle')}
        message={t('groups.emptyMessage')}
      >
        <Button variant="primary" onClick={() => setDialog({ mode: 'new' })}>
          {t('groups.new')}
        </Button>
      </EmptyState>
    )
  } else {
    content = (
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t('groups.listLabel')}
          className="flex w-80 shrink-0 flex-col overflow-auto border-r border-border p-3"
        >
          {visible.length === 0 ? (
            <p className="px-2 py-6 text-center text-fg-muted">{t('groups.noMatches')}</p>
          ) : (
            <>
              <GroupList
                title={t('groups.managedSection')}
                groups={visible.filter((g) => g.managed)}
                selectedId={selected?.id}
                onSelect={setSelectedId}
              />
              <GroupList
                title={t('groups.signInSection')}
                hint={t('groups.signInSectionHint')}
                groups={visible.filter((g) => !g.managed)}
                selectedId={selected?.id}
                onSelect={setSelectedId}
              />
            </>
          )}
        </nav>
        <div className="min-w-0 flex-1 overflow-auto">
          {selected ? (
            <GroupDetails
              key={selected.id}
              group={selected}
              onEdit={() => setDialog({ mode: 'edit', group: selected })}
              onCreate={() => setDialog({ mode: 'fromSignIn', value: selected.id })}
              onDeleted={() => setSelectedId(null)}
            />
          ) : (
            <EmptyState
              icon={<UsersIcon />}
              title={t('groups.selectTitle')}
              message={t('groups.selectMessage')}
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label={t('groups.toolbar')} bordered className="px-5">
        <ToolbarGroup className="w-80 max-w-full">
          <div className="min-w-0 flex-1">
            <SearchField
              label={t('groups.search')}
              placeholder={t('groups.search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </ToolbarGroup>
        <ToolbarGroup className="min-w-0 flex-1">
          {changeError !== null && (
            <InlineStatus tone="danger" role="alert">
              {t('changeError', { error: errorText(changeError) })}
            </InlineStatus>
          )}
        </ToolbarGroup>
        <ToolbarSpacer />
        <ToolbarGroup>
          {changeError !== null && (
            <Button variant="subtle" size="sm" onClick={clearChangeError}>
              {t('dismiss')}
            </Button>
          )}
          <Button variant="primary" onClick={() => setDialog({ mode: 'new' })}>
            {t('groups.new')}
          </Button>
        </ToolbarGroup>
      </Toolbar>
      <div className="flex min-h-0 flex-1 flex-col">{content}</div>
      <GroupDialog
        target={dialog}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onSaved={(id) => {
          setSearch('')
          setSelectedId(id)
        }}
      />
    </div>
  )
}

/** One section of the group list (created groups, or values from sign-in); hidden if empty. */
function GroupList({
  title,
  hint,
  groups,
  selectedId,
  onSelect
}: {
  title: string
  hint?: string
  groups: AdminGroup[]
  selectedId: string | undefined
  onSelect: (id: string) => void
}): React.JSX.Element | null {
  const id = useId()
  if (groups.length === 0) return null
  return (
    <section aria-labelledby={id} className="mb-3 flex flex-col gap-1 last:mb-0">
      <h4 id={id} className="px-2 text-ui-xs font-semibold tracking-wide text-fg-muted uppercase">
        {title}
      </h4>
      {hint && <p className="px-2 text-ui-sm text-fg-muted">{hint}</p>}
      <ul className="flex flex-col gap-0.5">
        {groups.map((group) => (
          <li key={group.id}>
            <GroupListItem
              group={group}
              selected={group.id === selectedId}
              onSelect={() => onSelect(group.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

function GroupListItem({
  group,
  selected,
  onSelect
}: {
  group: AdminGroup
  selected: boolean
  onSelect: () => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const name = group.name || group.id
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cx(
        'flex w-full flex-col gap-0.5 rounded-control px-2 py-1.5 text-left',
        selected ? 'bg-accent-subtle text-fg' : 'hover:bg-hover'
      )}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span
          className={cx(
            'min-w-0 font-medium',
            group.managed ? 'truncate' : 'font-mono text-ui-sm break-all'
          )}
        >
          {name}
        </span>
        {group.isAdminGroup && (
          <Badge tone="accent" title={t('source.adminGroupHint')}>
            {t('source.adminGroup')}
          </Badge>
        )}
        {group.managed && group.signInMembers.length > 0 && (
          <Badge title={t('source.signInHint')}>{t('source.signIn')}</Badge>
        )}
      </span>
      <span className="flex w-full min-w-0 items-center gap-2 text-ui-sm text-fg-muted">
        {group.managed && name !== group.id && (
          <span className="min-w-0 truncate font-mono">{group.id}</span>
        )}
        <span className="ml-auto shrink-0">
          {t('groups.memberCount', { count: memberCount(group) })}
        </span>
      </span>
    </button>
  )
}
