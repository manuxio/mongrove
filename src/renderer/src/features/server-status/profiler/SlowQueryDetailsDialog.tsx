import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { isCollectionScanPlan } from '@shared/indexes/suggest'
import { formatShellValue } from '@shared/query/shell-format'
import type { SlowQueryEntry } from '@shared/types/server-status'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { useFormat } from '@renderer/lib/i18n'
import { openQuery } from '../../history/reopen'
import { IndexSuggestion } from '../../indexes/IndexSuggestion'
import { decodePayload } from '../decode'
import { DocumentDialog } from '../DocumentDialog'
import { suggestionTarget } from '../suggestion-target'
import { shapeToQueryText } from './profiler-model'

/**
 * A profile entry: summary (duration, plan, documents examined), the command, an index
 * suggestion on COLLSCAN, *Open in a query tab*, and the whole document as a tree.
 */
export function SlowQueryDetailsDialog({
  entry,
  connectionId,
  createLocked,
  onClose
}: {
  entry: SlowQueryEntry | null
  connectionId: string
  createLocked: boolean
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation(['serverStatus', 'indexes'])
  const { formatNumber } = useFormat()
  const raw = useMemo(() => (entry ? decodePayload(entry.raw) : null), [entry])
  const command = useMemo(() => (entry ? decodePayload(entry.command) : null), [entry])
  const target = useMemo(
    () => (entry ? suggestionTarget(connectionId, entry.ns, command) : null),
    [entry, connectionId, command]
  )
  const collscan = entry !== null && isCollectionScanPlan(entry.planSummary)
  const dash = t('indicators.none')

  return (
    <DocumentDialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('slow.detailsTitle')}
      description={entry?.ns}
      value={raw}
    >
      {entry && (
        <div className="flex flex-col gap-3">
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            {[
              [t('slow.duration'), t('slow.ms', { ms: formatNumber(entry.millis) })],
              [t('slow.plan'), entry.planSummary ?? dash],
              [
                t('slow.docsExamined'),
                entry.docsExamined === undefined ? dash : formatNumber(entry.docsExamined)
              ],
              [
                t('slow.keysExamined'),
                entry.keysExamined === undefined ? dash : formatNumber(entry.keysExamined)
              ],
              [
                t('slow.returned'),
                entry.nreturned === undefined ? dash : formatNumber(entry.nreturned)
              ],
              [
                t('slow.client'),
                [entry.client, entry.appName, entry.user].filter(Boolean).join(' · ') || dash
              ]
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline gap-2">
                <dt className="text-fg-muted">{label}</dt>
                <dd className="font-medium break-all text-fg">{value}</dd>
              </div>
            ))}
          </dl>
          {command !== null && (
            <CodeBlock label={t('slow.command')} language="shell">
              {formatShellValue(command, 2)}
            </CodeBlock>
          )}
          {collscan && target && (
            <IndexSuggestion
              target={target.target}
              shape={target.shape}
              locked={createLocked}
              lockedReason={t('indexes:toolbar.createLocked')}
            />
          )}
          {target && (
            <div>
              <Button
                size="sm"
                onClick={() => {
                  openQuery(target.target, shapeToQueryText(target.shape))
                  onClose()
                }}
              >
                {t('slow.openInTab')}
              </Button>
            </div>
          )}
        </div>
      )}
    </DocumentDialog>
  )
}
