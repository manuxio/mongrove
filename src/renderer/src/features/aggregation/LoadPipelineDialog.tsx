import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH, type SavedPipeline } from '@shared/types/library'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { SearchField } from '@renderer/components/ui/SearchField'
import { HistoryIcon } from '../history/icons'
import { useLibraryStore } from '../library/library-store'
import { RenameEditor } from '../library/RenameEditor'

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
  /** The pipeline whose description or name is being edited in place. */
  const [editing, setEditing] = useState<{ id: string; what: EditKind } | null>(null)

  const available = useMemo(
    () => savedPipelinesFor(pipelines, { database, collection }),
    [pipelines, database, collection]
  )
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (term === '') return available
    return available.filter((p) =>
      [p.name, p.description, ...p.stages.flatMap((s) => [s.operator, s.name, s.body])].some(
        (text) => text.toLowerCase().includes(term)
      )
    )
  }, [available, search])

  const load = (pipeline: SavedPipeline): void => {
    onLoad(pipeline)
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
          // Escape while editing a description or a name cancels the edit, not the dialog.
          if (editing === null) return
          event.preventDefault()
          setEditing(null)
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
              {shown.map((pipeline) => (
                <PipelineRow
                  key={pipeline.id}
                  pipeline={pipeline}
                  siblings={pipelines}
                  editing={editing?.id === pipeline.id ? editing.what : null}
                  onEdit={(what) => setEditing(what === null ? null : { id: pipeline.id, what })}
                  onLoad={() => load(pipeline)}
                  onDelete={() => setDeleting(pipeline)}
                />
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

/** What of a saved pipeline is edited in place. */
type EditKind = 'description' | 'name'

interface PipelineRowProps {
  pipeline: SavedPipeline
  /** Every saved pipeline (a rename must not take another one's name). */
  siblings: readonly SavedPipeline[]
  /** What is being edited in place, if anything. */
  editing: EditKind | null
  onEdit: (editing: EditKind | null) => void
  onLoad: () => void
  onDelete: () => void
}

/** One saved pipeline: name, scope, description, stage operators and its actions. */
function PipelineRow({
  pipeline,
  siblings,
  editing,
  onEdit,
  onLoad,
  onDelete
}: PipelineRowProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { t: tl } = useTranslation('library')
  return (
    <li
      onDoubleClick={editing !== null ? undefined : onLoad}
      className="flex flex-col gap-1.5 rounded-control border border-border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        {editing === 'name' ? (
          <div className="min-w-0 flex-1">
            <RenameEditor
              entry={pipeline}
              siblings={siblings}
              onSave={(name) => savePipelineCopy(pipeline, { name })}
              onDone={() => onEdit(null)}
            />
          </div>
        ) : (
          <span className="min-w-0 flex-1 font-medium break-words">{pipeline.name}</span>
        )}
        <Badge tone={pipeline.scope === 'collection' ? 'accent' : 'neutral'}>
          {pipeline.scope === 'collection' ? tl('load.scopeCollection') : tl('load.scopeGlobal')}
        </Badge>
      </div>
      {editing === 'description' ? (
        <DescriptionEditor pipeline={pipeline} onDone={() => onEdit(null)} />
      ) : (
        pipeline.description !== '' && (
          <p
            title={pipeline.description}
            className="line-clamp-2 break-words whitespace-pre-line text-fg-muted"
          >
            {pipeline.description}
          </p>
        )
      )}
      <p className="font-mono text-ui-sm break-words text-fg-muted">
        {pipeline.stages.map((stage) => stage.operator).join(' → ')}
      </p>
      {editing === null && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            aria-label={tl('rename.buttonOf', { name: pipeline.name })}
            onClick={() => onEdit('name')}
          >
            {tl('rename.button')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('load.editDescriptionOf', { name: pipeline.name })}
            onClick={() => onEdit('description')}
          >
            {t('load.editDescription')}
          </Button>
          <Button size="sm" variant="danger-ghost" onClick={onDelete}>
            {tl('load.delete')}
          </Button>
          <Button size="sm" variant="primary" onClick={onLoad}>
            {tl('load.load')}
          </Button>
        </div>
      )}
    </li>
  )
}

/**
 * Saves a pipeline again by id with `change` applied (name or description); its scope,
 * stages and options are resent unchanged.
 */
async function savePipelineCopy(
  pipeline: SavedPipeline,
  change: { name?: string; description?: string }
): Promise<void> {
  const { id, name, scope, database, collection, description, stages, options } = pipeline
  await window.api.library.savePipeline({
    id,
    name: change.name ?? name,
    scope,
    database,
    collection,
    description: change.description ?? description,
    stages,
    ...(options ? { options } : {})
  })
}

/** Edits a saved pipeline's description in place. */
function DescriptionEditor({
  pipeline,
  onDone
}: {
  pipeline: SavedPipeline
  onDone: () => void
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const [text, setText] = useState(pipeline.description)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await savePipelineCopy(pipeline, { description: text.trim() === '' ? '' : text })
      onDone()
    } catch {
      setError(t('load.descriptionFailed'))
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label={t('load.description')}>
        {(ids) => (
          <Textarea
            id={ids.id}
            aria-describedby={ids.describedBy}
            value={text}
            placeholder={t('load.descriptionPlaceholder')}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH}
            rows={3}
            disabled={busy}
            autoFocus
          />
        )}
      </Field>
      {error && (
        <InlineStatus tone="danger" role="alert">
          {error}
        </InlineStatus>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="subtle" onClick={onDone} disabled={busy}>
          {t('load.cancelDescription')}
        </Button>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy}>
          {t('load.saveDescription')}
        </Button>
      </div>
    </div>
  )
}
