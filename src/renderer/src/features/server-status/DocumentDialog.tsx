import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '@renderer/components/ui/Dialog'
import type { TreeRoot } from '../results/tree-model'
import { TreeView } from '../results/TreeView'

const ROOT_EXPANDED: ReadonlySet<string> = new Set(['0'])

/**
 * A server document (raw serverStatus, an operation, a profile entry) in the results tree
 * view, read-only, with optional content above it (summary, index suggestion).
 */
export function DocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  value,
  children
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  /** Decoded document (BSON values), or null while loading. */
  value: unknown
  children?: ReactNode
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const roots = useMemo<TreeRoot[]>(
    () => (value === null ? [] : [{ label: t('details.root'), value, type: 'document' }]),
    [value, t]
  )
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="xl"
    >
      <div className="flex flex-col gap-3">
        {children}
        <div className="h-[55vh] overflow-hidden rounded-control border border-border">
          <TreeView roots={roots} ariaLabel={title} initialExpanded={ROOT_EXPANDED} />
        </div>
      </div>
    </Dialog>
  )
}
