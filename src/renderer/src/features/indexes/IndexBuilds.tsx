import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import type { IndexBuild } from '@shared/types/indexes'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { formatIndexKey } from '../explorer/index-format'

interface IndexBuildsProps {
  builds: IndexBuild[]
  target: CollectionRef
  /** Write actions are shown (the tab is unlocked). */
  editable: boolean
  /** The connection asks for typed confirmation: the collection name must be typed. */
  typedConfirmation: boolean
  /** After a build was cancelled. */
  onCancelled: () => void
}

/** The names of a build as one string (`a_1, b_1`): data, not translated. */
const namesOf = (build: IndexBuild): string => build.indexes.join(', ')

/**
 * Index builds in progress on the collection (features/indexes.md): names, keys, progress
 * and, while the tab is unlocked, *Cancel build…* (confirmed, killOp of the build).
 */
export function IndexBuilds({
  builds,
  target,
  editable,
  typedConfirmation,
  onCancelled
}: IndexBuildsProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const [cancelling, setCancelling] = useState<IndexBuild | null>(null)

  return (
    <section
      aria-label={t('builds.title')}
      className="flex flex-col gap-2 rounded-panel border border-border bg-surface-muted px-3 py-2"
    >
      <h3 className="m-0 text-ui-sm font-semibold text-fg-muted">{t('builds.title')}</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {builds.map((build) => (
          <li key={namesOf(build)} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SpinnerIcon className="size-3.5 shrink-0 text-accent-text" aria-hidden />
            <span className="min-w-0 break-words">
              {t('builds.names', { count: build.indexes.length, names: namesOf(build) })}
            </span>
            <span className="min-w-0 font-mono text-ui-sm break-words text-fg-muted">
              {build.keys.map((key) => formatIndexKey(key)).join(' · ')}
            </span>
            <span className="text-ui-sm text-fg-muted">
              {[
                build.progress
                  ? t('builds.progress', { percent: build.progress.done / build.progress.total })
                  : null,
                build.secondsRunning === undefined
                  ? null
                  : t('builds.running', { seconds: build.secondsRunning })
              ]
                .filter((part) => part !== null)
                .join(' · ')}
            </span>
            {editable && (
              <Button
                size="sm"
                variant="danger-ghost"
                className="ml-auto"
                aria-label={t('builds.cancelLabel', { names: namesOf(build) })}
                onClick={() => setCancelling(build)}
              >
                {t('builds.cancel')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => {
          if (!open) setCancelling(null)
        }}
        title={t('builds.cancelTitle')}
        message={
          cancelling && (
            <div className="flex flex-col gap-2">
              <p>
                {t('builds.cancelMessage', {
                  count: cancelling.indexes.length,
                  names: namesOf(cancelling),
                  namespace: `${target.database}.${target.collection}`
                })}
              </p>
              <CodeBlock>{cancelling.keys.map((key) => formatIndexKey(key)).join('\n')}</CodeBlock>
            </div>
          )
        }
        confirmLabel={t('builds.cancelConfirm')}
        danger
        typedConfirmation={typedConfirmation ? target.collection : undefined}
        onConfirm={async () => {
          if (!cancelling) return
          await window.api.indexes.cancelBuild({
            connectionId: target.connectionId,
            database: target.database,
            collection: target.collection,
            indexes: cancelling.indexes,
            ...(typedConfirmation ? { confirmName: target.collection } : {})
          })
          onCancelled()
        }}
      />
    </section>
  )
}
