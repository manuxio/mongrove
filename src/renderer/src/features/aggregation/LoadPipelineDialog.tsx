import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedPipeline } from '@shared/types/library'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchField } from '@renderer/components/ui/SearchField'
import { HistoryIcon } from '../history/icons'
import { useLibraryStore } from '../library/library-store'

export interface LoadPipelineDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  database: string
  collection: string
  /** Replaces the tab's pipeline with the saved one. */
  onLoad: (pipeline: SavedPipeline) => void
}

/** Saved pipelines usable on a collection: its own first, then the global ones, by name. */
export function savedPipelinesFor(
  pipelines: readonly SavedPipeline[],
  ref: { database: string; collection: string }
): SavedPipeline[] {
  const byName = (a: SavedPipeline, b: SavedPipeline): number => a.name.localeCompare(b.name)
  const own = pipelines.filter(
    (p) =>
      p.scope === 'collection' && p.database === ref.database && p.collection === ref.collection
  )
  const global = pipelines.filter((p) => p.scope === 'global')
  return [...own.sort(byName), ...global.sort(byName)]
}

/** Load pipeline: this collection's saved pipelines, then the global ones. */
export function LoadPipelineDialog({
  open,
  onOpenChange,
  database,
  collection,
  onLoad
}: LoadPipelineDialogProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { t: tl } = useTranslation('library')
  const pipelines = useLibraryStore((s) => s.pipelines)
  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<SavedPipeline | null>(null)

  const available = useMemo(
    () => savedPipelinesFor(pipelines, { database, collection }),
    [pipelines, database, collection]
  )
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (term === '') return available
    return available.filter((p) =>
      [p.name, ...p.stages.flatMap((s) => [s.operator, s.name, s.body])].some((text) =>
        text.toLowerCase().includes(term)
      )
    )
  }, [available, search])

  const load = (pipeline: SavedPipeline): void => {
    onLoad(pipeline)
    onOpenChange(false)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} title={t('load.title')} size="md">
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
              {shown.map((pipeline) => (
                <li
                  key={pipeline.id}
                  onDoubleClick={() => load(pipeline)}
                  className="flex flex-col gap-1.5 rounded-control border border-border p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 font-medium break-words">{pipeline.name}</span>
                    <Badge tone={pipeline.scope === 'collection' ? 'accent' : 'neutral'}>
                      {pipeline.scope === 'collection'
                        ? tl('load.scopeCollection')
                        : tl('load.scopeGlobal')}
                    </Badge>
                  </div>
                  <p className="font-mono text-ui-sm break-words text-fg-muted">
                    {pipeline.stages.map((stage) => stage.operator).join(' → ')}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="danger-ghost" onClick={() => setDeleting(pipeline)}>
                      {tl('load.delete')}
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => load(pipeline)}>
                      {tl('load.load')}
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
        confirmLabel={tl('load.deleteConfirm')}
        danger
        onConfirm={async () => {
          if (deleting) await window.api.library.delete(deleting.id)
        }}
      />
    </>
  )
}
