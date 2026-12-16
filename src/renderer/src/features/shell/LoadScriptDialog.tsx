import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedScript } from '@shared/types/library'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchField } from '@renderer/components/ui/SearchField'
import { HistoryIcon } from '../history/icons'
import { useLibraryStore } from '../library/library-store'
import { savedScriptsFor, searchScripts } from './scripts'

export interface LoadScriptDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connectionId: string
  /** Puts the script in the editor (the caller asks first when the editor is not empty). */
  onLoad: (script: SavedScript) => void
}

/** Load script: this connection's saved scripts, then the global ones. */
export function LoadScriptDialog({
  open,
  onOpenChange,
  connectionId,
  onLoad
}: LoadScriptDialogProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  const scripts = useLibraryStore((s) => s.scripts)
  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<SavedScript | null>(null)

  const available = useMemo(() => savedScriptsFor(scripts, connectionId), [scripts, connectionId])
  const shown = useMemo(() => searchScripts(available, search), [available, search])

  const load = (script: SavedScript): void => {
    onOpenChange(false)
    onLoad(script)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} title={t('scripts.loadTitle')} size="md">
        {available.length === 0 ? (
          <EmptyState
            icon={<HistoryIcon />}
            title={t('scripts.emptyTitle')}
            message={t('scripts.emptyMessage')}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <SearchField
              label={t('scripts.search')}
              placeholder={t('scripts.search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              autoFocus
            />
            {shown.length === 0 && <p className="text-fg-muted">{t('scripts.noMatch')}</p>}
            <ul aria-label={t('scripts.list')} className="flex flex-col gap-2">
              {shown.map((script) => (
                <ScriptRow
                  key={script.id}
                  script={script}
                  onLoad={() => load(script)}
                  onDelete={() => setDeleting(script)}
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
        title={t('scripts.deleteTitle')}
        message={t('scripts.deleteMessage', { name: deleting?.name ?? '' })}
        confirmLabel={t('scripts.deleteConfirm')}
        danger
        onConfirm={async () => {
          if (deleting) await window.api.library.delete(deleting.id)
        }}
      />
    </>
  )
}

/** One saved script: name, scope, description, the start of its code and its actions. */
function ScriptRow({
  script,
  onLoad,
  onDelete
}: {
  script: SavedScript
  onLoad: () => void
  onDelete: () => void
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  return (
    <li
      onDoubleClick={onLoad}
      className="flex flex-col gap-1.5 rounded-control border border-border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 font-medium break-words">{script.name}</span>
        <Badge tone={script.scope === 'connection' ? 'accent' : 'neutral'}>
          {script.scope === 'connection' ? t('scripts.badgeConnection') : t('scripts.badgeGlobal')}
        </Badge>
      </div>
      {script.description !== '' && (
        <p
          title={script.description}
          className="line-clamp-2 break-words whitespace-pre-line text-fg-muted"
        >
          {script.description}
        </p>
      )}
      <pre className="line-clamp-3 font-mono text-ui-sm break-all whitespace-pre-wrap text-fg-muted">
        {script.code}
      </pre>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant="danger-ghost"
          aria-label={t('scripts.deleteOf', { name: script.name })}
          onClick={onDelete}
        >
          {t('scripts.delete')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          aria-label={t('scripts.loadOf', { name: script.name })}
          onClick={onLoad}
        >
          {t('scripts.load')}
        </Button>
      </div>
    </li>
  )
}
