import { useTranslation } from 'react-i18next'
import { parsePipeline, writeTargetOf } from '@shared/aggregation/pipeline'
import type { SavedConnection } from '@shared/types/connection'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { LockIcon } from '@renderer/components/ui/icons'
import { AlertIcon } from '../results/icons'
import { enabledStages } from './state'
import type { AggregationController } from './use-aggregation-controller'

interface WriteConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: AggregationController
  connection: SavedConnection | undefined
  /** The tab is read-only (its lock or read-only access): $out / $merge cannot run. */
  locked: boolean
}

/**
 * Explicit confirmation before a pipeline ending with `$out` / `$merge` runs: names the
 * collection written to and, on connections with typed confirmation, asks to type its name.
 * While the tab is locked, explains that it must be unlocked first.
 */
export function WriteConfirmDialog({
  open,
  onOpenChange,
  controller,
  connection,
  locked
}: WriteConfirmDialogProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const stages = enabledStages(controller.state.stages)
  const parsed = parsePipeline(stages)
  const last = parsed.ok ? parsed.pipeline[parsed.pipeline.length - 1] : undefined
  const target = writeTargetOf(last, controller.target.database)
  const operator = stages[stages.length - 1]?.operator ?? ''

  if (locked || !target) {
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('write.title', { operator })}
        size="sm"
      >
        {locked ? (
          <EmptyState
            icon={<LockIcon />}
            title={t('write.lockedTitle')}
            message={t('write.lockedMessage')}
          />
        ) : (
          <EmptyState
            icon={<AlertIcon />}
            tone="danger"
            title={t('write.invalidTitle')}
            message={t('write.invalidMessage')}
          />
        )}
      </Dialog>
    )
  }

  const typed = connection?.config.appearance.typedConfirmation ?? false
  const namespace = `${target.database}.${target.collection}`
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('write.title', { operator })}
      message={
        <div className="flex flex-col gap-2">
          <p>
            {operator === '$merge'
              ? t('write.mergeMessage', { target: namespace })
              : t('write.outMessage', { target: namespace })}
          </p>
          <p className="text-fg-muted">
            {t('write.stages', { count: stages.length, connection: connection?.config.name ?? '' })}
          </p>
        </div>
      }
      confirmLabel={t('write.confirm', { operator })}
      danger
      {...(typed ? { typedConfirmation: target.collection } : {})}
      onConfirm={() => controller.runWrite(typed ? target.collection : undefined)}
    />
  )
}
