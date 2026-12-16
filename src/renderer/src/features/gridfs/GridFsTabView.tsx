import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toIpc } from '@shared/bson-serialize'
import type { BucketRef } from '@shared/types/gridfs'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, DatabaseIcon, SearchIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { Splitter } from '@renderer/components/ui/Splitter'
import { useFormat } from '@renderer/lib/i18n'
import { useSavedConnection } from '../connections/store'
import { useTabLock } from '../documents/useTabLock'
import type { GridFsTab } from '../tabs/types'
import { DeleteFilesDialog, RenameFileDialog } from './GridFsDialogs'
import { GridFsDetailPanel } from './GridFsDetailPanel'
import { GridFsError } from './GridFsError'
import { GridFsFileTable } from './GridFsFileTable'
import { GridFsPager } from './GridFsPager'
import { GridFsActionBar, GridFsSearchBar } from './GridFsToolbar'
import { GridFsTransferBar } from './GridFsTransferBar'
import {
  EMPTY_GRIDFS_FILTER,
  applySearch,
  clickRow,
  goToPage,
  keepOnPage,
  reloadList,
  setPageSize,
  toggleAllChecked,
  toggleChecked,
  toggleSort,
  type GridFsTabState
} from './state'
import { updateGridFsTab, useGridFsTab } from './store'
import { downloadFiles, uploadBrowserFiles, uploadWithDialog, useTransfersStore } from './transfers'
import { useGridFsFiles, type GridFsFile } from './use-gridfs-files'

const DETAIL_MIN = 280
const DETAIL_MAX = 900

/**
 * Files of a GridFS bucket (PROJECT.md §9, features/gridfs.md): search, sort, pages; a
 * detail panel with preview and playback; download, upload, rename and delete. F5 (focus in
 * the tab) reloads the list.
 */
export function GridFsTabView({ tab }: { tab: GridFsTab }): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const { formatBytes, formatNumber } = useFormat()
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const state = useGridFsTab(tab.id)
  const bucket = useMemo<BucketRef>(
    () => ({ connectionId: tab.connectionId, database: tab.database, bucket: tab.bucket }),
    [tab.connectionId, tab.database, tab.bucket]
  )
  const { load, count, stats } = useGridFsFiles(bucket, state)
  const transferRunning = useTransfersStore((s) => s.running[tab.id] !== undefined)
  const [deleting, setDeleting] = useState<GridFsFile[] | null>(null)
  const [renaming, setRenaming] = useState<GridFsFile | null>(null)
  const [autoPlayKey, setAutoPlayKey] = useState<string | null>(null)
  const [detailWidth, setDetailWidth] = useState(420)

  const update = (reducer: (s: GridFsTabState) => GridFsTabState): void =>
    updateGridFsTab(tab.id, reducer)

  const data = load.state === 'ready' ? load.data : load.state === 'loading' ? load.previous : null
  const files = useMemo(() => data?.files ?? [], [data])
  const pageKeys = useMemo(() => files.map((f) => f.key), [files])

  // A new page: forget the selection of files that are no longer listed.
  useEffect(() => {
    if (load.state === 'ready') updateGridFsTab(tab.id, (s) => keepOnPage(s, pageKeys))
  }, [load.state, pageKeys, tab.id])

  const focused = files.find((f) => f.key === state.focusedKey) ?? null
  const checkedFiles = files.filter((f) => state.checked.includes(f.key))
  const editable = !lock.readOnly
  const changed = (): void => update(reloadList)

  const download = (list: readonly GridFsFile[]): void => {
    void downloadFiles(
      tab.id,
      bucket,
      list.map((f) => ({ id: toIpc(f.id), filename: f.filename }))
    )
  }
  const afterUpload = (result: { status: string; files: number } | null): void => {
    if (result && result.files > 0) changed()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    changed()
  }

  const summary = ((): string | null => {
    const parts: string[] = []
    if (data && data.files.length > 0) {
      const from = data.firstIndex + 1
      const to = data.firstIndex + data.files.length
      parts.push(
        count === null
          ? t('summary.range', { from: formatNumber(from), to: formatNumber(to) })
          : t('summary.rangeOf', {
              from: formatNumber(from),
              to: formatNumber(to),
              total: formatNumber(count)
            })
      )
    }
    if (stats) {
      parts.push(
        t('summary.bucket', {
          count: stats.files,
          formatted: formatNumber(stats.files),
          size: formatBytes(stats.totalBytes)
        })
      )
    }
    return parts.length > 0 ? parts.join(' · ') : null
  })()

  const searching =
    JSON.stringify(state.filter) !== JSON.stringify(EMPTY_GRIDFS_FILTER) || state.page > 0

  return (
    <div
      role="region"
      aria-label={t('tab.label', { bucket: tab.bucket })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-2 px-4 pt-2 pb-4"
    >
      <GridFsSearchBar
        draft={state.draft}
        onDraftChange={(draft) => update((s) => ({ ...s, draft }))}
        onSearch={() => update(applySearch)}
        onRefresh={changed}
        loading={load.state === 'loading'}
      />
      <GridFsActionBar
        summary={summary}
        selected={checkedFiles.length}
        lock={lock}
        transferRunning={transferRunning}
        onDownload={() => download(checkedFiles)}
        onUpload={() => void uploadWithDialog(tab.id, bucket).then(afterUpload)}
        onUploadFiles={(list) => void uploadBrowserFiles(tab.id, bucket, list).then(afterUpload)}
        onDelete={() => setDeleting(checkedFiles)}
      />
      <GridFsTransferBar tabId={tab.id} />

      <div className="flex min-h-0 flex-1 gap-0">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {load.state === 'error' ? (
            <EmptyState icon={<AlertIcon />} tone="danger" title={t('state.errorTitle')}>
              <div className="flex flex-col items-center gap-3">
                <GridFsError error={load.error} />
                <Button onClick={changed}>{t('state.retry')}</Button>
              </div>
            </EmptyState>
          ) : data === null ? (
            <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('state.loading')} />
          ) : data.files.length === 0 ? (
            searching ? (
              <EmptyState
                icon={<SearchIcon />}
                title={t('state.noMatchTitle')}
                message={t('state.noMatchMessage')}
              />
            ) : (
              <EmptyState
                icon={<DatabaseIcon />}
                title={t('state.emptyTitle')}
                message={t('state.emptyMessage')}
              />
            )
          ) : (
            <GridFsFileTable
              files={data.files}
              sort={state.sort}
              checked={state.checked}
              focusedKey={state.focusedKey}
              onSort={(field) => update((s) => toggleSort(s, field))}
              onRowClick={(file, modifiers) => {
                setAutoPlayKey(null)
                update((s) => clickRow(s, file.key, pageKeys, modifiers))
              }}
              onToggleChecked={(file) => update((s) => toggleChecked(s, file.key, pageKeys))}
              onToggleAll={() => update((s) => toggleAllChecked(s, pageKeys))}
              onPlay={(file) => {
                setAutoPlayKey(file.key)
                update((s) => clickRow(s, file.key, pageKeys, { toggle: false, range: false }))
              }}
            />
          )}
          {data && (data.files.length > 0 || state.page > 0) && (
            <GridFsPager
              page={state.page}
              pageSize={state.pageSize}
              hasMore={data.hasMore}
              disabled={load.state === 'loading'}
              onPage={(page) => update((s) => goToPage(s, page))}
              onPageSize={(size) => update((s) => setPageSize(s, size))}
            />
          )}
        </div>
        {focused && (
          <>
            <Splitter
              value={detailWidth}
              min={DETAIL_MIN}
              max={DETAIL_MAX}
              onChange={setDetailWidth}
              label={t('detail.resize')}
              panelAfter
            />
            <div className="flex min-h-0 shrink-0 flex-col" style={{ width: detailWidth }}>
              <GridFsDetailPanel
                bucket={bucket}
                file={focused}
                autoPlay={autoPlayKey === focused.key}
                editable={editable}
                transferRunning={transferRunning}
                onDownload={() => download([focused])}
                onRename={() => setRenaming(focused)}
                onDelete={() => setDeleting([focused])}
              />
            </div>
          </>
        )}
      </div>

      <DeleteFilesDialog
        files={deleting}
        onClose={() => setDeleting(null)}
        bucket={bucket}
        typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
        onDeleted={changed}
      />
      {renaming && (
        <RenameFileDialog
          file={renaming}
          bucket={bucket}
          onClose={() => setRenaming(null)}
          onRenamed={changed}
        />
      )}
    </div>
  )
}
