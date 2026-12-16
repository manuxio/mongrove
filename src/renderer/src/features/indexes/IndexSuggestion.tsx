import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import {
  formatIndexKeys,
  suggestIndex,
  type IndexSuggestion as Suggestion,
  type QueryShape
} from '@shared/indexes/suggest'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { CreateIndexDialog } from './CreateIndexDialog'
import { refreshTreeIndexes } from './use-indexes'

export interface IndexSuggestionProps {
  /** The collection the query ran on. */
  target: CollectionRef
  /** Filter and sort of the query; null when they cannot be read (invalid text). */
  shape: QueryShape | null
  /** Creating is not allowed (tab locked or read-only access). */
  locked: boolean
  /** Tooltip of the disabled button, already translated. */
  lockedReason?: string
}

/** Key documents of the collection's indexes; empty while loading or on error. */
function useExistingKeys(target: CollectionRef, version: number): unknown[] {
  const [keys, setKeys] = useState<unknown[]>([])
  const { connectionId, database, collection } = target
  useEffect(() => {
    let cancelled = false
    window.api.explorer.listIndexes({ connectionId, database, collection }).then(
      (indexes) => {
        if (!cancelled) setKeys(indexes.map((index) => fromIpc(index.key)))
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [connectionId, database, collection, version])
  return keys
}

/**
 * The index proposed for a query that does a COLLSCAN (features/index-suggestions.md):
 * its keys (Equality → Sort → Range) and *Create index…*, which opens the usual create
 * dialog with the keys filled in. Nothing is created without that dialog.
 */
export function IndexSuggestion({
  target,
  shape,
  locked,
  lockedReason
}: IndexSuggestionProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const [version, setVersion] = useState(0)
  const existing = useExistingKeys(target, version)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<string | null>(null)
  const suggestion = useMemo<Suggestion | null>(
    () => (shape ? suggestIndex(shape, existing) : null),
    [shape, existing]
  )

  const onCreated = (name: string): void => {
    setCreated(name)
    setVersion((v) => v + 1)
    refreshTreeIndexes(target)
  }

  if (created !== null) {
    return (
      <InlineStatus tone="success" role="status">
        {t('suggest.created', { name: created })}
      </InlineStatus>
    )
  }
  if (!suggestion || !suggestion.ok) {
    return (
      <InlineStatus tone="neutral">
        {t(`suggest.none.${suggestion ? suggestion.reason : 'unreadable'}`)}
      </InlineStatus>
    )
  }

  const keys = formatIndexKeys(suggestion.keys)
  const dash = t('suggest.noFields')
  const list = (fields: string[]): string => (fields.length > 0 ? fields.join(', ') : dash)
  return (
    <section
      aria-label={t('suggest.label')}
      className="flex min-w-0 flex-col gap-2 rounded-control border border-border bg-surface-muted p-3"
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className="text-fg-muted">{t('suggest.title')}</span>
        <code className="rounded bg-accent-subtle px-1.5 py-0.5 font-mono break-all text-accent-text select-text">
          {keys}
        </code>
      </p>
      <p className="text-ui-sm text-fg-muted">
        {t('suggest.rule', {
          equality: list(suggestion.equality),
          sort: list(suggestion.sort),
          range: list(suggestion.range)
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {/* The span carries the tooltip: a disabled button gets no pointer events. */}
        <span className="inline-flex" title={locked ? lockedReason : undefined}>
          <Button size="sm" onClick={() => setCreating(true)} disabled={locked}>
            {t('suggest.create')}
          </Button>
        </span>
        <span className="text-ui-sm text-fg-muted">{t('suggest.hint')}</span>
      </div>
      <CreateIndexDialog
        open={creating}
        onOpenChange={setCreating}
        target={target}
        onCreated={onCreated}
        initialValues={{ keys }}
      />
    </section>
  )
}
