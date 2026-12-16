import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  GRIDFS_UPLOADED_WITHIN_DAYS,
  type GridFsFilenameMode,
  type GridFsFilter
} from '@shared/types/gridfs'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { NativeSelect } from '@renderer/components/ui/Select'
import { SearchIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { useIsServerMode } from '@renderer/platform/mode'
import { LockToggle } from '../documents/LockToggle'
import type { TabLock } from '../documents/useTabLock'
import { RefreshIcon, TrashIcon } from '../results/icons'

const ANY_TIME = 'any'

interface GridFsSearchBarProps {
  draft: GridFsFilter
  onDraftChange: (draft: GridFsFilter) => void
  onSearch: () => void
  onRefresh: () => void
  loading: boolean
}

/** Filename (contains / regex), metadata query, upload date, Search and Refresh. */
export function GridFsSearchBar({
  draft,
  onDraftChange,
  onSearch,
  onRefresh,
  loading
}: GridFsSearchBarProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const set = (patch: Partial<GridFsFilter>): void => onDraftChange({ ...draft, ...patch })
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onSearch()
    }
  }
  const uploadedOptions = [
    { value: ANY_TIME, label: t('search.anyTime') },
    ...GRIDFS_UPLOADED_WITHIN_DAYS.map((days) => ({
      value: String(days),
      label: t('search.withinDays', { count: days })
    }))
  ]
  const modeOptions: { value: GridFsFilenameMode; label: string }[] = [
    { value: 'contains', label: t('search.contains') },
    { value: 'regex', label: t('search.regex') }
  ]

  return (
    <Toolbar label={t('search.label')} className="flex-wrap gap-y-2 px-0">
      <ToolbarGroup>
        <Input
          aria-label={t('search.filename')}
          placeholder={t('search.filenamePlaceholder')}
          value={draft.filename}
          onChange={(e) => set({ filename: e.target.value })}
          onKeyDown={onKeyDown}
          mono={draft.filenameMode === 'regex'}
          spellCheck={false}
          autoComplete="off"
          className="w-56"
        />
        <SegmentedControl
          size="sm"
          ariaLabel={t('search.mode')}
          value={draft.filenameMode}
          onChange={(filenameMode) => set({ filenameMode })}
          options={modeOptions}
        />
      </ToolbarGroup>
      <ToolbarGroup>
        <Input
          aria-label={t('search.query')}
          placeholder={t('search.queryPlaceholder')}
          value={draft.query}
          onChange={(e) => set({ query: e.target.value })}
          onKeyDown={onKeyDown}
          mono
          spellCheck={false}
          autoComplete="off"
          className="w-72"
        />
        <NativeSelect
          ariaLabel={t('search.uploaded')}
          value={draft.uploadedWithinDays === null ? ANY_TIME : String(draft.uploadedWithinDays)}
          onChange={(value) =>
            set({ uploadedWithinDays: value === ANY_TIME ? null : Number(value) })
          }
          options={uploadedOptions}
          className="w-40"
        />
      </ToolbarGroup>
      <ToolbarGroup>
        <Button variant="primary" onClick={onSearch}>
          <SearchIcon className="size-3.5" />
          {t('search.run')}
        </Button>
        <Button
          variant="ghost"
          onClick={onRefresh}
          disabled={loading}
          title={t('search.refreshTooltip')}
        >
          <RefreshIcon className="size-3.5" />
          {t('search.refresh')}
        </Button>
      </ToolbarGroup>
    </Toolbar>
  )
}

interface GridFsActionBarProps {
  /** e.g. "Files 1 to 50 of 1,204 · 2.3 GB in total" (already translated). */
  summary: string | null
  selected: number
  lock: TabLock
  transferRunning: boolean
  onDownload: () => void
  onUpload: () => void
  /** Server mode: the files chosen in the browser's picker. */
  onUploadFiles: (files: File[]) => void
  onDelete: () => void
}

/** Selection count, Download, Upload…, Delete… and the lock. */
export function GridFsActionBar({
  summary,
  selected,
  lock,
  transferRunning,
  onDownload,
  onUpload,
  onUploadFiles,
  onDelete
}: GridFsActionBarProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const serverMode = useIsServerMode()
  const input = useRef<HTMLInputElement>(null)
  const editable = !lock.readOnly
  const lockedTooltip = editable ? undefined : t('actions.locked')

  return (
    <Toolbar label={t('actions.label')} className="px-0">
      <ToolbarGroup>
        {summary && (
          <span className="text-fg-muted" role="status">
            {summary}
          </span>
        )}
      </ToolbarGroup>
      <ToolbarSpacer />
      <ToolbarGroup>
        {selected > 0 && (
          <span className="text-fg-muted">{t('actions.selected', { count: selected })}</span>
        )}
        <Button
          variant="ghost"
          onClick={onDownload}
          disabled={selected === 0 || transferRunning}
          title={selected === 0 ? t('actions.selectFirst') : undefined}
        >
          {t('actions.download')}
        </Button>
        <span className="inline-flex" title={lockedTooltip}>
          <Button
            variant="ghost"
            onClick={() => (serverMode ? input.current?.click() : onUpload())}
            disabled={!editable || transferRunning}
          >
            {t('actions.upload')}
          </Button>
        </span>
        {serverMode && (
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (files.length > 0) onUploadFiles(files)
            }}
          />
        )}
        <span className="inline-flex" title={lockedTooltip}>
          <Button variant="danger-ghost" onClick={onDelete} disabled={!editable || selected === 0}>
            <TrashIcon className="size-3.5" />
            {t('actions.delete')}
          </Button>
        </span>
        <LockToggle lock={lock} />
      </ToolbarGroup>
    </Toolbar>
  )
}
