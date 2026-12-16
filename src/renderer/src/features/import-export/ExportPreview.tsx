import { useTranslation } from 'react-i18next'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useAdminErrorText } from '../database-admin/errors'
import { buildPreviewRequest, type ExportDraft, type ExportInit } from './export-model'
import { useDebounced } from './use-debounced'
import { useKeyedLoad } from './use-keyed-load'

/** The first documents in the chosen format, written by main's own writer. */
export function ExportPreview({
  init,
  draft
}: {
  init: ExportInit
  draft: ExportDraft
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const errorText = useAdminErrorText()
  // Only what changes the output (not the destination).
  const key = JSON.stringify([
    draft.database,
    draft.collections,
    draft.query,
    draft.scope,
    draft.format,
    draft.options
  ])
  const debouncedKey = useDebounced(key, 400)
  const request = buildPreviewRequest(init, draft)
  const preview = useKeyedLoad(request && debouncedKey === key ? debouncedKey : null, () =>
    request ? window.api.importExport.previewExport(request) : Promise.reject(new Error('none'))
  )

  return (
    <section aria-label={t('preview.label')} className="flex min-w-0 flex-col gap-1">
      <h3 className="text-ui-sm text-fg-muted">{t('preview.label')}</h3>
      {preview.state === 'loading' && (
        <InlineStatus tone="busy">{t('preview.loading')}</InlineStatus>
      )}
      {preview.state === 'error' && (
        <InlineStatus tone="danger" role="alert">
          {errorText(preview.error)}
        </InlineStatus>
      )}
      {preview.state === 'ready' &&
        (preview.value.documents === 0 ? (
          <p className="text-fg-muted">{t('preview.empty')}</p>
        ) : (
          <div className="max-h-48 overflow-auto">
            <CodeBlock label={t('preview.label')}>{preview.value.text}</CodeBlock>
          </div>
        ))}
    </section>
  )
}
