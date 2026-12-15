/**
 * The *Changes* tab of the document editor: every change with its kind, path and the value
 * before and after, in shell syntax.
 */
import { useTranslation } from 'react-i18next'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'
import { BSON_TYPE_NAMES, bsonTypeOf } from '@renderer/features/results/bson-types'
import { fieldPathText } from '@shared/documents/copy-format'
import type { ChangeKind, DocumentChange } from '@shared/documents/diff'
import { formatShellValue } from '@shared/query/shell-format'

const TONES: Record<ChangeKind, BadgeTone> = {
  added: 'success',
  removed: 'danger',
  value: 'warning',
  type: 'accent',
  renamed: 'neutral'
}

/** Longest value shown; the whole value is in the JSON tab. */
const MAX_VALUE_LENGTH = 400

function shellText(value: unknown): string {
  const text = formatShellValue(value)
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text
}

export function ChangesList({
  changes
}: {
  changes: readonly DocumentChange[]
}): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  if (changes.length === 0) {
    return <p className="px-5 py-6 text-fg-muted">{t('changes.empty')}</p>
  }
  return (
    <ul aria-label={t('changes.label')} className="flex flex-col">
      {changes.map((change, index) => (
        <li
          key={`${index}:${change.path.join('\u0000')}`}
          className="flex flex-col gap-1.5 border-b border-border/60 px-5 py-3"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge tone={TONES[change.kind]}>{t(`changes.${change.kind}`)}</Badge>
            <span className="min-w-0 truncate font-mono text-accent-text select-text">
              {change.path.length === 0 ? t('changes.document') : fieldPathText(change.path)}
            </span>
            {change.kind === 'type' && (
              <span className="text-ui-sm text-fg-muted">
                {t('changes.typeChange', {
                  before: BSON_TYPE_NAMES[bsonTypeOf(change.before)],
                  after: BSON_TYPE_NAMES[bsonTypeOf(change.after)]
                })}
              </span>
            )}
            {change.kind === 'renamed' && change.oldKey !== undefined && (
              <span className="text-ui-sm text-fg-muted">
                {t('changes.renamedFrom', { oldKey: change.oldKey })}
              </span>
            )}
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-ui-sm">
            {change.kind !== 'added' && change.kind !== 'renamed' && (
              <>
                <dt className="text-fg-muted">{t('changes.before')}</dt>
                <dd className="font-mono break-all whitespace-pre-wrap select-text">
                  {shellText(change.before)}
                </dd>
              </>
            )}
            {change.kind !== 'removed' && (
              <>
                <dt className="text-fg-muted">{t('changes.after')}</dt>
                <dd className="font-mono break-all whitespace-pre-wrap select-text">
                  {shellText(change.after)}
                </dd>
              </>
            )}
          </dl>
        </li>
      ))}
    </ul>
  )
}
