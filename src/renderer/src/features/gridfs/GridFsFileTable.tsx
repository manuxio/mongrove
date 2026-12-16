import { useTranslation } from 'react-i18next'
import { previewKind } from '@shared/gridfs/content-type'
import { formatShellValue } from '@shared/query/shell-format'
import type { GridFsSort, GridFsSortField } from '@shared/types/gridfs'
import { cx } from '@renderer/components/ui/cx'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { PlayIcon } from '../results/icons'
import type { GridFsFile } from './use-gridfs-files'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted whitespace-nowrap'
const TD = 'px-3 py-row-y align-middle'

interface GridFsFileTableProps {
  files: readonly GridFsFile[]
  sort: GridFsSort
  checked: readonly string[]
  focusedKey: string | null
  onSort: (field: GridFsSortField) => void
  onRowClick: (file: GridFsFile, modifiers: { toggle: boolean; range: boolean }) => void
  onToggleChecked: (file: GridFsFile) => void
  onToggleAll: () => void
  onPlay: (file: GridFsFile) => void
}

/** The metadata sub-document on one line (shell syntax). */
function metadataLine(metadata: unknown): string {
  if (metadata === undefined || metadata === null) return ''
  return formatShellValue(metadata).replace(/\s+/g, ' ')
}

/** Files of the page: checkbox, play, filename, size, type, upload date and metadata. */
export function GridFsFileTable({
  files,
  sort,
  checked,
  focusedKey,
  onSort,
  onRowClick,
  onToggleChecked,
  onToggleAll,
  onPlay
}: GridFsFileTableProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const { formatBytes, formatDateTime } = useFormat()
  const allChecked = files.length > 0 && files.every((f) => checked.includes(f.key))
  const someChecked = !allChecked && files.some((f) => checked.includes(f.key))

  const header = (field: GridFsSortField, label: string, right = false): React.JSX.Element => {
    const active = sort.field === field
    return (
      <th
        scope="col"
        className={cx(TH, right && 'text-right')}
        aria-sort={active ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-control hover:text-fg"
          onClick={() => onSort(field)}
          title={t('table.sortBy', { column: label })}
        >
          {label}
          {active && (
            <ChevronDownIcon
              aria-hidden="true"
              className={cx('size-3', sort.direction === 1 && 'rotate-180')}
            />
          )}
        </button>
      </th>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-panel border border-border">
      <table className="w-full border-collapse" aria-label={t('table.label')}>
        <thead className="sticky top-0 z-10 border-b border-border bg-surface-muted">
          <tr>
            <th scope="col" className={cx(TH, 'w-8')}>
              <input
                type="checkbox"
                aria-label={t('table.selectAll')}
                checked={allChecked}
                ref={(el) => {
                  if (el) el.indeterminate = someChecked
                }}
                onChange={onToggleAll}
              />
            </th>
            <th scope="col" className={cx(TH, 'w-8')}>
              <span className="sr-only">{t('table.play')}</span>
            </th>
            {header('filename', t('table.filename'))}
            {header('length', t('table.size'), true)}
            {header('contentType', t('table.type'))}
            {header('uploadDate', t('table.uploaded'))}
            <th scope="col" className={TH}>
              {t('table.metadata')}
            </th>
          </tr>
        </thead>
        <tbody>
          {files.map((file) => {
            const isChecked = checked.includes(file.key)
            const focused = file.key === focusedKey
            const kind = previewKind(file.contentType.type)
            const metadata = metadataLine(file.metadata)
            return (
              <tr
                key={file.key}
                aria-selected={focused}
                onClick={(event) => {
                  if ((event.target as Element).closest('input,button')) return
                  onRowClick(file, {
                    toggle: event.ctrlKey || event.metaKey,
                    range: event.shiftKey
                  })
                }}
                className={cx(
                  'cursor-default border-b border-border last:border-b-0 select-none',
                  focused ? 'bg-accent-subtle' : isChecked ? 'bg-hover' : 'hover:bg-hover'
                )}
              >
                <td className={TD}>
                  <input
                    type="checkbox"
                    aria-label={t('table.select', { name: file.filename })}
                    checked={isChecked}
                    onChange={() => onToggleChecked(file)}
                  />
                </td>
                <td className={cx(TD, 'px-1')}>
                  {(kind === 'audio' || kind === 'video') && (
                    <IconButton
                      size="xs"
                      label={t('table.playFile', { name: file.filename })}
                      onClick={() => onPlay(file)}
                    >
                      <PlayIcon />
                    </IconButton>
                  )}
                </td>
                <td className={cx(TD, 'max-w-[28rem] truncate font-medium')} title={file.filename}>
                  {file.filename === '' ? (
                    <span className="text-fg-muted italic">{t('table.noName')}</span>
                  ) : (
                    file.filename
                  )}
                </td>
                <td className={cx(TD, 'text-right whitespace-nowrap tabular-nums')}>
                  {formatBytes(file.length)}
                </td>
                <td
                  className={cx(
                    TD,
                    'whitespace-nowrap',
                    file.contentType.guessed && 'text-fg-muted italic'
                  )}
                  title={file.contentType.guessed ? t('table.typeGuessed') : undefined}
                >
                  {file.contentType.type ?? ''}
                </td>
                <td className={cx(TD, 'whitespace-nowrap')}>
                  {file.uploadDate ? formatDateTime(file.uploadDate) : ''}
                </td>
                <td
                  className={cx(TD, 'max-w-[24rem] truncate font-mono text-ui-sm text-fg-muted')}
                  title={metadata}
                >
                  {metadata}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
