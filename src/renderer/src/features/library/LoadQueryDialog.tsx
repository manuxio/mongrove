import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedQuery } from '@shared/types/library'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchField } from '@renderer/components/ui/SearchField'
import { HistoryIcon } from '../history/icons'
import { QueryTextLine } from '../history/QueryTextLine'
import { savedQueriesFor, useLibraryStore } from './library-store'
import { RenameEditor } from './RenameEditor'

export interface LoadQueryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  database: string
  collection: string
  /** Puts the query in the tab's fields; `run` runs it at once. */
  onLoad: (query: SavedQuery, run: boolean) => void
}

/** Load query (features/saved-queries.md): this collection's saved queries, then global ones. */
export function LoadQueryDialog({
  open,
  onOpenChange,
  database,
  collection,
  onLoad
}: LoadQueryDialogProps): React.JSX.Element {
  const { t } = useTranslation('library')
  const queries = useLibraryStore((s) => s.queries)
  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<SavedQuery | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  const available = useMemo(
    () => savedQueriesFor(queries, { database, collection }),
    [queries, database, collection]
  )
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (term === '') return available
    return available.filter((q) =>
      [q.name, q.query.filter, q.query.projection, q.query.sort].some((text) =>
        text.toLowerCase().includes(term)
      )
    )
  }, [available, search])

  const load = (query: SavedQuery, run: boolean): void => {
    onLoad(query, run)
    onOpenChange(false)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('load.title')}
        size="md"
        onEscapeKeyDown={(event) => {
          // Escape while renaming cancels the rename, not the dialog.
          if (renamingId === null) return
          event.preventDefault()
          setRenamingId(null)
        }}
      >
        {available.length === 0 ? (
          <EmptyState
            icon={<HistoryIcon />}
            title={t('load.emptyTitle')}
            message={t('load.emptyMessage')}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <SearchField
              label={t('load.search')}
              placeholder={t('load.search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              autoFocus
            />
            {shown.length === 0 && <p className="text-fg-muted">{t('load.noMatch')}</p>}
            <ul aria-label={t('load.list')} className="flex flex-col gap-2">
              {shown.map((query) => (
                <li
                  key={query.id}
                  onDoubleClick={renamingId === query.id ? undefined : () => load(query, true)}
                  className="flex flex-col gap-1.5 rounded-control border border-border p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {renamingId === query.id ? (
                      <div className="min-w-0 flex-1">
                        <RenameEditor
                          entry={query}
                          siblings={queries}
                          onSave={async (name) => {
                            const { id, scope, database, collection } = query
                            await window.api.library.save({
                              id,
                              name,
                              scope,
                              database,
                              collection,
                              query: query.query
                            })
                          }}
                          onDone={() => setRenamingId(null)}
                        />
                      </div>
                    ) : (
                      <span className="min-w-0 flex-1 font-medium break-words">{query.name}</span>
                    )}
                    <Badge tone={query.scope === 'collection' ? 'accent' : 'neutral'}>
                      {query.scope === 'collection'
                        ? t('load.scopeCollection')
                        : t('load.scopeGlobal')}
                    </Badge>
                  </div>
                  <QueryTextLine query={query.query} />
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('rename.buttonOf', { name: query.name })}
                      disabled={renamingId === query.id}
                      onClick={() => setRenamingId(query.id)}
                    >
                      {t('rename.button')}
                    </Button>
                    <Button size="sm" variant="danger-ghost" onClick={() => setDeleting(query)}>
                      {t('load.delete')}
                    </Button>
                    <Button size="sm" onClick={() => load(query, false)}>
                      {t('load.load')}
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => load(query, true)}>
                      {t('load.loadRun')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null)
        }}
        title={t('load.deleteTitle')}
        message={t('load.deleteMessage', { name: deleting?.name ?? '' })}
        confirmLabel={t('load.deleteConfirm')}
        danger
        onConfirm={async () => {
          if (deleting) await window.api.library.delete(deleting.id)
        }}
      />
    </>
  )
}
