import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STAGE_OPERATOR_NAMES, isWriteOperator } from '@shared/aggregation/operators'
import type { CompletionFieldKind } from '@shared/query/completion'
import { Button } from '@renderer/components/ui/Button'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect, type SelectOption } from '@renderer/components/ui/Select'
import { useFieldCompletion } from '../autocomplete/use-field-completion'
import { useParseErrorText } from '../query/ShellField'
import { PlusIcon } from '../../app/icons'
import {
  addStage,
  changeOperator,
  createStage,
  removeStage,
  updateStage,
  type StageState
} from './state'
import type { AggregationController } from './use-aggregation-controller'

/** Operator of the first stage added to an empty pipeline. */
const FIRST_OPERATOR = '$match'

/** Stages that keep the collection's document shape (field names still apply after them). */
const SHAPE_PRESERVING = new Set(['$match', '$sort', '$limit', '$skip', '$sample'])

/** Field kind of the autocompletion for a stage body, when the collection's fields apply. */
const COMPLETION_KINDS: Record<string, CompletionFieldKind> = {
  $match: 'filter',
  $sort: 'sort',
  $project: 'projection'
}

/**
 * Field-name autocompletion applies to `$match`, `$sort` and `$project` bodies while every
 * enabled stage before them keeps the documents' shape (features/aggregation-editor.md).
 */
export function completionKind(
  stages: readonly StageState[],
  stage: StageState
): CompletionFieldKind | null {
  const kind = COMPLETION_KINDS[stage.operator]
  if (!kind) return null
  const index = stages.findIndex((s) => s.id === stage.id)
  const before = stages.slice(0, Math.max(0, index)).filter((s) => s.enabled)
  return before.every((s) => SHAPE_PRESERVING.has(s.operator)) ? kind : null
}

/**
 * The stage panel (mockup 03): Operator menu, title, Rename stage, Delete, the body editor in
 * shell syntax with its template, and live validation.
 */
export function StageEditor({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { state, update } = controller
  const index = state.stages.findIndex((s) => s.id === state.selectedStageId)
  const stage = state.stages[index]

  if (!stage) {
    return (
      <section
        aria-label={t('editor.label')}
        className="flex min-h-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
      >
        <EmptyState
          icon={<PlusIcon />}
          title={t('editor.emptyTitle')}
          message={t('editor.emptyMessage')}
        >
          <Button
            variant="primary"
            onClick={() => update((s) => addStage(s, createStage(FIRST_OPERATOR)))}
          >
            {t('editor.addMatch')}
          </Button>
        </EmptyState>
      </section>
    )
  }
  return <StageEditorBody key={stage.id} controller={controller} stage={stage} number={index + 1} />
}

function StageEditorBody({
  controller,
  stage,
  number
}: {
  controller: AggregationController
  stage: StageState
  number: number
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { state, update, validation, target } = controller
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(stage.name)
  const errorText = useParseErrorText()
  const result = validation.stages[stage.id]
  const message = result ? errorText(result) : null
  const kind = completionKind(state.stages, stage)
  const setBody = (body: string): void => update((s) => updateStage(s, stage.id, { body }))
  const suggest = useFieldCompletion({
    target: kind ? target : null,
    kind: kind ?? 'filter',
    value: stage.body,
    onChange: setBody,
    textareaRef
  })

  // Operator names are MongoDB names: not translated. An operator outside the menu (pasted
  // pipeline) is kept as an option.
  const options: SelectOption<string>[] = [
    ...(STAGE_OPERATOR_NAMES.includes(stage.operator) ? [] : [stage.operator]),
    ...STAGE_OPERATOR_NAMES
  ].map((name) => ({ value: name, label: name }))

  const saveName = (): void => {
    update((s) => updateStage(s, stage.id, { name: draftName.trim() }))
    setRenaming(false)
  }

  const title = stage.name
    ? t('editor.titleNamed', { number, name: stage.name })
    : t('editor.title', { number })
  const errorId = `stage-${stage.id}-error`

  return (
    <section
      aria-label={t('editor.label')}
      className="flex min-h-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2">
        <span className="text-fg-muted" aria-hidden="true">
          {t('editor.operator')}
        </span>
        <NativeSelect
          ariaLabel={t('editor.operator')}
          value={stage.operator}
          onChange={(operator) => update((s) => changeOperator(s, stage.id, operator))}
          options={options}
          className="w-44 font-mono"
        />
        {renaming ? (
          <form
            className="flex min-w-0 flex-1 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              saveName()
            }}
          >
            <Input
              aria-label={t('editor.nameLabel')}
              value={draftName}
              placeholder={t('editor.namePlaceholder')}
              maxLength={200}
              autoFocus
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setDraftName(stage.name)
                  setRenaming(false)
                }
              }}
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="sm" variant="primary">
              {t('editor.renameSave')}
            </Button>
          </form>
        ) : (
          <h3 className="min-w-0 flex-1 truncate font-medium text-fg" title={title}>
            {title}
          </h3>
        )}
        {!renaming && (
          <Button
            variant="ghost"
            onClick={() => {
              setDraftName(stage.name)
              setRenaming(true)
            }}
          >
            {t('editor.rename')}
          </Button>
        )}
        <Button variant="danger-ghost" onClick={() => update((s) => removeStage(s, stage.id))}>
          {t('editor.delete')}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col p-2">
        <CodeEditor
          ref={textareaRef}
          aria-label={t('editor.bodyLabel', { operator: stage.operator })}
          value={stage.body}
          onChange={setBody}
          language="shell"
          softWrap
          invalid={!!message}
          aria-describedby={
            [message ? errorId : null, suggest.warningsId].filter(Boolean).join(' ') || undefined
          }
          onKeyDown={suggest.onKeyDown}
          onInput={suggest.onInput}
          onSelect={suggest.onSelect}
          onFocus={suggest.onFocus}
          onBlur={suggest.onBlur}
          {...suggest.ariaProps}
          className="min-h-0 flex-1"
        />
        {suggest.popup}
        {suggest.warnings}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-1.5">
        {message ? (
          <div id={errorId} className="min-w-0">
            <InlineStatus tone="danger" role="status">
              {message}
            </InlineStatus>
          </div>
        ) : result ? (
          <InlineStatus tone="success">{t('editor.valid')}</InlineStatus>
        ) : null}
        {!stage.enabled && <span className="text-ui-sm text-fg-muted">{t('editor.disabled')}</span>}
        {isWriteOperator(stage.operator) && (
          <span className="text-ui-sm text-warning">{t('editor.writes')}</span>
        )}
      </footer>
    </section>
  )
}
