import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatShellValue } from '@shared/query/shell-format'
import type { BucketRef } from '@shared/types/gridfs'
import { Button } from '@renderer/components/ui/Button'
import { useFormat } from '@renderer/lib/i18n'
import { copyText } from '@renderer/lib/clipboard'
import { TreeView } from '../results/TreeView'
import { rootRowId, type TreeRoot } from '../results/tree-model'
import { GridFsPreview } from './GridFsPreview'
import type { GridFsFile } from './use-gridfs-files'

interface GridFsDetailPanelProps {
  bucket: BucketRef
  file: GridFsFile
  autoPlay: boolean
  editable: boolean
  transferRunning: boolean
  onDownload: () => void
  onRename: () => void
  onDelete: () => void
}

const EXPANDED_ROOT: ReadonlySet<string> = new Set([rootRowId(0)])

/** One property row of the detail list. */
function Property({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-all select-text">{children}</dd>
    </>
  )
}

/**
 * The selected file: properties, preview, actions and the file document in the read-only
 * tree view of the results.
 */
export function GridFsDetailPanel({
  bucket,
  file,
  autoPlay,
  editable,
  transferRunning,
  onDownload,
  onRename,
  onDelete
}: GridFsDetailPanelProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const { formatBytes, formatDateTime, formatNumber } = useFormat()
  const roots = useMemo<TreeRoot[]>(
    () => [{ label: t('detail.document'), value: file.document }],
    [file.document, t]
  )
  const aliases = file.document['aliases']
  const lockedTooltip = editable ? undefined : t('actions.locked')

  return (
    <aside
      aria-label={t('detail.label', { name: file.filename })}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-panel border border-border p-3"
    >
      <h2 className="text-ui-lg font-semibold break-all">
        {file.filename === '' ? t('table.noName') : file.filename}
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Property label={t('detail.size')}>
          {formatBytes(file.length)}{' '}
          <span className="text-fg-muted">
            {t('detail.bytes', { count: file.length, formatted: formatNumber(file.length) })}
          </span>
        </Property>
        <Property label={t('detail.type')}>
          {file.contentType.type ?? t('detail.unknownType')}
          {file.contentType.guessed && (
            <span className="text-fg-muted"> {t('detail.guessed')}</span>
          )}
        </Property>
        <Property label={t('detail.uploaded')}>
          {file.uploadDate ? formatDateTime(file.uploadDate) : ''}
        </Property>
        {file.chunkSize !== null && (
          <Property label={t('detail.chunkSize')}>{formatBytes(file.chunkSize)}</Property>
        )}
        {file.md5 !== null && (
          <Property label={t('detail.md5')}>
            <span className="font-mono text-ui-sm">{file.md5}</span>
          </Property>
        )}
        {aliases !== undefined && (
          <Property label={t('detail.aliases')}>
            <span className="font-mono text-ui-sm">{formatShellValue(aliases)}</span>
          </Property>
        )}
      </dl>

      <div className="flex flex-wrap gap-1">
        <Button variant="secondary" size="sm" onClick={onDownload} disabled={transferRunning}>
          {t('actions.download')}
        </Button>
        <span className="inline-flex" title={lockedTooltip}>
          <Button variant="secondary" size="sm" onClick={onRename} disabled={!editable}>
            {t('actions.rename')}
          </Button>
        </span>
        <span className="inline-flex" title={lockedTooltip}>
          <Button variant="danger-ghost" size="sm" onClick={onDelete} disabled={!editable}>
            {t('actions.delete')}
          </Button>
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void copyText(formatShellValue(file.id)).catch(() => undefined)}
        >
          {t('actions.copyId')}
        </Button>
      </div>

      <section aria-label={t('preview.label')} className="flex flex-col gap-2">
        <h3 className="text-ui-sm font-semibold text-fg-muted">{t('preview.title')}</h3>
        <GridFsPreview key={file.key} bucket={bucket} file={file} autoPlay={autoPlay} />
      </section>

      <section className="flex min-h-48 flex-1 flex-col gap-2">
        <h3 className="text-ui-sm font-semibold text-fg-muted">{t('detail.documentTitle')}</h3>
        <div className="flex min-h-48 flex-1 flex-col overflow-hidden rounded-control border border-border">
          <TreeView
            key={file.key}
            roots={roots}
            ariaLabel={t('detail.documentLabel')}
            initialExpanded={EXPANDED_ROOT}
          />
        </div>
      </section>
    </aside>
  )
}
