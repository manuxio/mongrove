import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, SearchIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SearchField } from '@renderer/components/ui/SearchField'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { useConnectionsStore } from '../connections/store'
import { useErrorText } from '../connections/error-text'
import { AccessMatrix } from './AccessMatrix'
import { AddUserDialog } from './AddUserDialog'
import { filterAccess, sortGroups, sortUsers } from './matrix'
import { useAdminStore } from './store'
import { UsersTable } from './UsersTable'

/** Administration › Access: search, users table and access matrix. */
export function AccessSection(): React.JSX.Element {
  const { t, i18n } = useTranslation('admin')
  const errorText = useErrorText()
  const { users, groups, assignments, status, loadError, changeError, load, clearChangeError } =
    useAdminStore()
  const connections = useConnectionsStore((state) => state.saved)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    void load()
    // Assignments change elsewhere too (another admin): reload when told.
    return window.api.admin.onAccessChanged(() => void load())
  }, [load])

  const locale = i18n.resolvedLanguage ?? i18n.language
  const sorted = useMemo(() => sortUsers(users, locale), [users, locale])
  const filtered = useMemo(
    () => filterAccess(sorted, sortGroups(groups, locale), connections, search),
    [sorted, groups, locale, connections, search]
  )

  let content: React.JSX.Element
  if (status === 'loading' || status === 'idle') {
    content = <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('loading')} />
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
  } else if (search.trim() && filtered.rows.length === 0 && filtered.groupRows.length === 0) {
    content = (
      <EmptyState
        icon={<SearchIcon />}
        title={t('noMatchesTitle')}
        message={t('noMatchesMessage')}
      />
    )
  } else {
    content = (
      <div className="flex flex-col gap-6 px-5 py-4">
        <UsersTable users={filtered.users} searching={search.trim() !== ''} />
        <AccessMatrix
          rows={filtered.rows}
          groupRows={filtered.groupRows}
          columns={filtered.columns}
          assignments={assignments}
        />
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label={t('toolbar')} bordered className="px-5">
        <ToolbarGroup className="w-80 max-w-full">
          <div className="min-w-0 flex-1">
            <SearchField
              label={t('search')}
              placeholder={t('search')}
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
          <Button variant="primary" onClick={() => setAdding(true)}>
            {t('addUser.open')}
          </Button>
        </ToolbarGroup>
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto">{content}</div>
      <AddUserDialog open={adding} onOpenChange={setAdding} />
    </div>
  )
}
