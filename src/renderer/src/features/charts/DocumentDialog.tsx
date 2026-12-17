import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import { formatShellValue } from '@shared/query/shell-format'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { Dialog } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { randomId } from '@renderer/lib/random-id'
import { idOf } from './values'

interface DocumentDialogProps {
  target: CollectionRef
  /** The point's document as the chart read it (only the fields used). */
  document: unknown
  /** Read the whole document from the collection by `_id` (query tabs). */
  fetchById: boolean
  onClose: () => void
}

type Loaded = { status: 'loading' } | { status: 'done'; document: unknown } | { status: 'failed' }

/** The document of a clicked point, read-only, in shell syntax. */
export function DocumentDialog({
  target,
  document,
  fetchById,
  onClose
}: DocumentDialogProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const id = idOf(document)
  const canFetch = fetchById && id !== undefined
  const [loaded, setLoaded] = useState<Loaded>(
    canFetch ? { status: 'loading' } : { status: 'done', document }
  )

  useEffect(() => {
    if (!canFetch) return
    let active = true
    const operationId = randomId()
    window.api.query
      .find({
        ...target,
        operationId,
        query: {
          filter: `{ _id: ${formatShellValue(id)} }`,
          projection: '',
          sort: '',
          skip: 0,
          limit: 1
        },
        page: 0,
        pageSize: 1
      })
      .then((response) => {
        if (!active) return
        const documents = fromIpc(response.documents)
        const found = Array.isArray(documents) ? (documents as unknown[])[0] : undefined
        setLoaded(found === undefined ? { status: 'failed' } : { status: 'done', document: found })
      })
      .catch(() => {
        if (active) setLoaded({ status: 'done', document })
      })
    return () => {
      active = false
      window.api.query.cancel(operationId).catch(() => undefined)
    }
  }, [canFetch, id, target, document])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('document.title')}
      description={`${target.database}.${target.collection}`}
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('document.close')}
        </Button>
      }
    >
      {loaded.status === 'loading' && (
        <InlineStatus tone="busy">{t('document.loading')}</InlineStatus>
      )}
      {loaded.status === 'failed' && (
        <InlineStatus tone="warning">{t('document.notFound')}</InlineStatus>
      )}
      {loaded.status === 'done' && (
        <div className="flex max-h-[60vh] min-h-0 flex-col">
          <CodeBlock label={t('document.title')} language="shell" fill>
            {formatShellValue(loaded.document, 2)}
          </CodeBlock>
        </div>
      )}
    </Dialog>
  )
}
