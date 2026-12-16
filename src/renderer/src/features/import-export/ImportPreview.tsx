import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import type { ImportPreviewRequest, ImportPreviewResponse } from '@shared/types/import-export'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { documentRoots } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import { useAdminErrorText } from '../database-admin/errors'
import { buildImportPreviewRequest, type ImportDraft } from './import-model'
import { useDocumentErrorText } from './use-job-text'
import { useDebounced } from './use-debounced'
import { useKeyedLoad } from './use-keyed-load'

/** The first documents of the file as they will be inserted (tree view with BSON types). */
export function ImportPreview({
  draft,
  onFields
}: {
  draft: ImportDraft
  /** The file's fields (CSV columns), e.g. to suggest upsert keys. */
  onFields?: (response: ImportPreviewResponse) => void
}): React.JSX.Element | null {
  const { t } = useTranslation('importExport')
  const { t: tr } = useTranslation('results')
  const errorText = useAdminErrorText()
  const documentError = useDocumentErrorText()
  const request = buildImportPreviewRequest(draft)
  const key = useDebounced(request ? JSON.stringify(request) : null, 300)
  const preview = useKeyedLoad(key, () => {
    const parsed = JSON.parse(key ?? 'null') as ImportPreviewRequest
    return window.api.importExport.previewImport(parsed).then((response) => {
      onFields?.(response)
      return { response, documents: fromIpc<unknown[]>(response.documents) }
    })
  })
  const roots = useMemo(
    () => (preview.state === 'ready' ? documentRoots(preview.value.documents, 1) : []),
    [preview]
  )

  if (preview.state === 'idle') return null
  return (
    <section aria-label={t('importPreview.label')} className="flex min-w-0 flex-col gap-1">
      <h3 className="text-ui-sm text-fg-muted">{t('importPreview.label')}</h3>
      {preview.state === 'loading' && (
        <InlineStatus tone="busy">{t('preview.loading')}</InlineStatus>
      )}
      {preview.state === 'error' && (
        <InlineStatus tone="danger" role="alert">
          {errorText(preview.error)}
        </InlineStatus>
      )}
      {preview.state === 'ready' && (
        <>
          {preview.value.response.error && (
            <InlineStatus tone="warning" role="alert">
              {documentError(preview.value.response.error)}
            </InlineStatus>
          )}
          {preview.value.response.entries && preview.value.response.entry === undefined ? (
            <p className="text-fg-muted">{t('importPreview.chooseEntry')}</p>
          ) : preview.value.documents.length === 0 ? (
            <p className="text-fg-muted">{t('importPreview.empty')}</p>
          ) : (
            <div className="h-56 overflow-hidden rounded-panel border border-border">
              <TreeView key={key} roots={roots} ariaLabel={tr('tree.label')} />
            </div>
          )}
        </>
      )}
    </section>
  )
}
