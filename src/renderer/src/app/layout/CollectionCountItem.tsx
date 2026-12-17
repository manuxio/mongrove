import { useTranslation } from 'react-i18next'
import { SpinnerIcon } from '../../components/ui/icons'
import { useCollectionCount } from './use-collection-count'

/**
 * Status bar item of the active collection: *Count documents* until the user asks, then
 * the estimated total (click to count again). Never counted on its own
 * (features/manual-count.md).
 */
export function CollectionCountItem(): React.JSX.Element | null {
  const { t } = useTranslation('layout')
  const collection = useCollectionCount()
  if (!collection) return null
  const { state } = collection

  if (state.status === 'running') {
    return (
      <span role="status" className="flex items-center gap-1.5">
        <SpinnerIcon className="size-3" />
        {t('statusBar.counting', { collection: collection.collection })}
      </span>
    )
  }

  const label =
    state.status === 'done'
      ? t('statusBar.collectionCount', { collection: collection.collection, count: state.count })
      : state.status === 'error'
        ? t('statusBar.countFailed')
        : t('statusBar.countDocuments')
  const title =
    state.status === 'done'
      ? t('statusBar.countAgainTooltip')
      : t('statusBar.countTooltip', { collection: collection.collection })

  return (
    <button
      type="button"
      onClick={collection.count}
      title={title}
      className={`rounded-chip px-1.5 hover:bg-hover hover:text-fg${state.status === 'error' ? ' text-danger' : ''}`}
    >
      {label}
    </button>
  )
}
