import { useId, useState, type Dispatch } from 'react'
import { useTranslation } from 'react-i18next'
import type { BuilderIssue } from '@shared/bulk/builder'
import type { CollectionRef } from '@shared/types/explorer'
import { Badge } from '@renderer/components/ui/Badge'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { FieldError, FieldHint } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { randomId } from '@renderer/lib/random-id'
import { useParseErrorText } from '../query/ShellField'
import { ChangeRowCard } from './ChangeRowCard'
import { CodePanel } from './CodePanel'
import type { ChangeResult, EditorAction, EditorState } from './editor-reducer'
import { codeHeight } from './ExpressionEditor'
import { PlusIcon } from './icons'
import { useIssueText } from './issues'
import { Section } from './Section'

interface ChangesSectionProps {
  step: number
  state: EditorState
  dispatch: Dispatch<EditorAction>
  change: ChangeResult
  target: CollectionRef
  /** Full mongosh code of the change, or null while it is not valid. */
  shellCode: string | null
  onOpenInShell: (code: string) => void
  /** Rows the user has touched (their problems are shown) — or all after a run attempt. */
  touched: ReadonlySet<string>
  onTouch: (rowId: string) => void
}

/** Step 2: the changes, as builder rows or as code (features/bulk-changes.md, "2 · Changes"). */
export function ChangesSection({
  step,
  state,
  dispatch,
  change,
  target,
  shellCode,
  onOpenInShell,
  touched,
  onTouch
}: ChangesSectionProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const issueText = useIssueText()
  const codeId = useId()
  const parseErrorText = useParseErrorText()
  const [focusRow, setFocusRow] = useState<string | null>(null)

  const issues: readonly BuilderIssue[] =
    !change.ok && change.builder && !change.builder.ok ? change.builder.issues : []
  const issuesOf = (rowId: string): BuilderIssue[] =>
    issues.filter((issue) => issue.rowId === rowId)
  const globalIssue = issues.find((issue) => issue.rowId === '')
  const kind = change.ok ? change.kind : null

  const addRow = (): void => {
    const id = randomId()
    setFocusRow(id)
    dispatch({ type: 'addRow', id })
  }

  const aside = (
    <>
      {state.mode === 'builder' && (
        <span className="text-ui-sm text-fg-muted">
          {t('changes.count', { count: state.rows.length })}
        </span>
      )}
      {kind && (
        <Badge tone="neutral">
          {kind === 'pipeline' ? t('changes.kindPipeline') : t('changes.kindOperators')}
        </Badge>
      )}
    </>
  )

  const codeError =
    state.mode === 'code' &&
    state.code.trim() !== '' &&
    !change.ok &&
    change.code &&
    !change.code.ok
      ? parseErrorText({ ok: false, error: change.code.error })
      : null

  return (
    <Section step={step} title={t('section.changes')} aside={aside}>
      {state.modeNote && (
        <InlineStatus tone="warning" role="alert">
          {t(state.modeNote.code, { detail: state.modeNote.detail ?? '' })}
        </InlineStatus>
      )}
      {state.mode === 'builder' ? (
        <>
          {state.rows.length > 0 ? (
            <ol className="flex flex-col gap-3">
              {state.rows.map((row, index) => (
                <ChangeRowCard
                  key={row.id}
                  row={row}
                  index={index}
                  count={state.rows.length}
                  target={target}
                  issues={issuesOf(row.id)}
                  showIssues={touched.has(row.id)}
                  autoFocus={focusRow === row.id}
                  onChange={(update) => {
                    onTouch(row.id)
                    dispatch({ type: 'updateRow', id: row.id, update })
                  }}
                  onRemove={() => dispatch({ type: 'removeRow', id: row.id })}
                  onMove={(by) => dispatch({ type: 'moveRow', id: row.id, by })}
                />
              ))}
            </ol>
          ) : (
            globalIssue && <p className="text-fg-muted">{issueText(globalIssue)}</p>
          )}
          <button
            type="button"
            onClick={addRow}
            className="flex min-h-control items-center justify-center gap-1.5 rounded-panel border border-dashed border-border-strong text-fg-muted transition-colors hover:bg-hover hover:text-fg"
          >
            <PlusIcon className="size-3.5" />
            {t('changes.add')}
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={codeId} className="text-fg-muted">
            {t('codeMode.label')}
          </label>
          <div style={{ height: codeHeight(state.code, 6, 18) }}>
            <CodeEditor
              id={codeId}
              value={state.code}
              onChange={(code) => dispatch({ type: 'setCode', code })}
              language="shell"
              invalid={!!codeError}
              placeholder={t('codeMode.placeholder')}
              aria-describedby={`${codeId}-hint`}
              className="h-full w-full"
            />
          </div>
          {codeError && <FieldError live>{codeError}</FieldError>}
          <FieldHint id={`${codeId}-hint`}>{t('codeMode.hint')}</FieldHint>
        </div>
      )}
      <CodePanel code={shellCode} kind={kind} onOpenInShell={onOpenInShell} />
    </Section>
  )
}
