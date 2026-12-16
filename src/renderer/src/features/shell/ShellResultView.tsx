import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchIcon } from '../results/icons'
import { TableView } from '../results/TableView'
import { documentRoots } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import { resultJson, type ShellResult } from './state'

/**
 * One "Result N" output tab: the batch in the Tree / Table views of the query tab
 * (read-only: shell results are not pages of a collection) or as JSON.
 */
export function ShellResultView({ result }: { result: ShellResult }): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: ts } = useTranslation('shell')
  const roots = useMemo(
    () => documentRoots(result.documents, result.firstIndex + 1),
    [result.documents, result.firstIndex]
  )
  const json = useMemo(
    () => (result.viewMode === 'json' ? resultJson(result.ejson) : ''),
    [result.viewMode, result.ejson]
  )

  if (result.documents.length === 0) {
    return <EmptyState icon={<SearchIcon />} title={ts('result.empty')} />
  }
  return (
    <div className={`h-full min-h-0 ${result.loadingMore ? 'opacity-60' : ''}`}>
      {result.viewMode === 'tree' ? (
        // A new batch starts collapsed.
        <TreeView
          key={`${result.id}:${result.firstIndex}`}
          roots={roots}
          ariaLabel={t('tree.label')}
        />
      ) : result.viewMode === 'table' ? (
        <TableView
          documents={result.documents}
          pageKey={result.documents}
          ariaLabel={t('table.label')}
        />
      ) : (
        <div className="flex h-full min-h-0 flex-col p-2">
          <CodeBlock label={ts('result.jsonLabel')} fill>
            {json}
          </CodeBlock>
        </div>
      )}
    </div>
  )
}
