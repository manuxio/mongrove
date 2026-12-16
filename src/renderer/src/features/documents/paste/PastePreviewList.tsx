import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatShellValue } from '@shared/query/shell-format'
import type { PasteEntry } from '@shared/documents/paste-parser'
import type { PasteIdMode } from '@shared/types/paste'
import { compactValue } from '../../results/bson-types'
import { keepsId, labelValue } from './paste-model'

/** Rows rendered in the list; the rest are counted. */
export const LISTED_ROWS = 500

interface PastePreviewListProps {
  entries: readonly PasteEntry[]
  idMode: PasteIdMode
  /** Selects the entry's text in the editor. */
  onShowEntry: (entry: PasteEntry) => void
}

/** The documents found: label, fields and `_id` treatment; invalid ones in red. */
export function PastePreviewList({
  entries,
  idMode,
  onShowEntry
}: PastePreviewListProps): React.JSX.Element {
  const { t } = useTranslation('paste')
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())
  const listed = entries.slice(0, LISTED_ROWS)
  const more = entries.length - listed.length

  const toggle = (index: number): void =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })

  return (
    <div className="min-h-0 overflow-auto rounded-control border border-border">
      <ul aria-label={t('listLabel')} className="divide-y divide-border">
        {listed.map((entry, index) => {
          const document = entry.document
          if (!document) {
            return (
              <li key={index}>
                <button
                  type="button"
                  title={t('row.showError')}
                  onClick={() => onShowEntry(entry)}
                  className="flex w-full items-center gap-2 bg-danger/10 px-3 py-1.5 text-left font-mono text-ui-sm text-danger hover:bg-danger/15"
                >
                  <span aria-hidden="true" className="w-4 text-center font-bold">
                    !
                  </span>
                  <span className="flex-1">{t('row.line', { line: entry.line })}</span>
                  <span className="font-sans">{t('row.invalid')}</span>
                </button>
              </li>
            )
          }
          const open = expanded.has(index)
          const fields = Object.keys(document).length
          return (
            <li key={index}>
              <div className="flex items-center gap-2 px-3 py-1.5 text-ui-sm">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={open ? t('row.collapse') : t('row.expand')}
                  onClick={() => toggle(index)}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-border-strong text-fg-muted hover:text-fg"
                >
                  {open ? '−' : '+'}
                </button>
                <button
                  type="button"
                  onClick={() => onShowEntry(entry)}
                  className="min-w-0 flex-1 truncate text-left font-mono"
                >
                  {compactValue(labelValue(document))}
                </button>
                <span className="shrink-0 text-fg-muted">
                  {t('row.fields', { count: fields })} ·{' '}
                  {keepsId(document, idMode) ? t('row.idKept') : t('row.newId')}
                </span>
              </div>
              {open && (
                <pre className="max-h-64 overflow-auto border-t border-border bg-surface-muted px-3 py-2 font-mono text-ui-sm whitespace-pre select-text">
                  {formatShellValue(document, 2)}
                </pre>
              )}
            </li>
          )
        })}
      </ul>
      {more > 0 && (
        <p className="px-3 py-1.5 text-ui-sm text-fg-muted">{t('more', { count: more })}</p>
      )}
    </div>
  )
}
