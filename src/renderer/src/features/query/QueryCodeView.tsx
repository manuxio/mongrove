import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { buildFindShellCode } from '@shared/query/shell-code'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { CopyIcon } from '../results/icons'
import { copyText } from '../results/value-display'
import { parseCountField, type QueryFields } from './state'

interface QueryCodeViewProps {
  target: CollectionRef
  fields: QueryFields
}

/** The typed query as MongoDB Shell code, with a Copy code button (§4). */
export function QueryCodeView({ target, fields }: QueryCodeViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const code = useMemo(() => {
    const query: QueryText = {
      filter: fields.filter,
      projection: fields.projection,
      sort: fields.sort,
      skip: parseCountField(fields.skip) ?? 0,
      limit: parseCountField(fields.limit) ?? 0
    }
    return buildFindShellCode(target, query)
  }, [target, fields])

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-fg-muted">{t('code.label')}</span>
        <Button size="sm" onClick={() => copyText(code)}>
          <CopyIcon />
          {t('code.copy')}
        </Button>
      </div>
      <pre
        tabIndex={0}
        aria-label={t('code.label')}
        className="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-surface-muted p-3 font-mono break-all whitespace-pre-wrap text-fg select-text"
      >
        {code}
      </pre>
    </div>
  )
}
