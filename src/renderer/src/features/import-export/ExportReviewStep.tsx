import { useTranslation } from 'react-i18next'
import { useIsServerMode } from '@renderer/platform/mode'
import { isMultiFile, type ExportDraft, type ExportInit } from './export-model'

/** Step 4: what will be written, before *Export*. */
export function ExportReviewStep({
  init,
  draft
}: {
  init: ExportInit
  draft: ExportDraft
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const serverMode = useIsServerMode()
  const multi = isMultiFile(init, draft)
  const rows: [string, string][] = [
    [t('review.format'), t(`format.names.${draft.format}`)],
    [
      t('review.source'),
      init.origin === 'tree'
        ? t('review.collections', { count: draft.collections.length, database: draft.database })
        : draft.scope === 'page'
          ? t('review.page')
          : init.origin === 'aggregation'
            ? t('review.pipeline')
            : t('review.query')
    ],
    [
      t('review.destination'),
      serverMode
        ? t('review.download')
        : multi && draft.multiTarget === 'folder'
          ? t('review.folder', { path: draft.path ?? '' })
          : (draft.path ?? '')
    ]
  ]
  if (draft.format === 'json' || draft.format === 'ndjson') {
    rows.push([t('format.ejsonMode'), t(`format.${draft.options.ejson}`)])
  }
  if ((draft.format === 'csv' || draft.format === 'xlsx') && draft.options.fields.length > 0) {
    rows.push([t('review.fields'), draft.options.fields.join(', ')])
  }
  if (draft.options.compression !== 'none') {
    rows.push([t('format.compression'), t(`format.compressions.${draft.options.compression}`)])
  }

  return (
    <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-fg-muted">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
