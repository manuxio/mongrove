import { useId, type Dispatch } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_BULK_BATCH_SIZE, MIN_BULK_BATCH_SIZE } from '@shared/types/bulk'
import { FieldError } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsServerMode } from '@renderer/platform/mode'
import { batchSizeOf, type EditorAction, type EditorState } from './editor-reducer'
import { Section } from './Section'

/** Step 3: backup, batches and typed confirmation (features/bulk-changes.md, "3 · Run"). */
export function RunSection({
  step,
  state,
  dispatch,
  typedName,
  disabled
}: {
  step: number
  state: EditorState
  dispatch: Dispatch<EditorAction>
  /** Collection name to type, when the connection asks for it. */
  typedName: string | null
  disabled: boolean
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const serverMode = useIsServerMode()
  const sizeId = useId()
  const sizeInvalid = state.batched && batchSizeOf(state.batchSize) === null
  const method = state.kind === 'update' ? 'updateMany' : 'deleteMany'
  return (
    <Section step={step} title={t('section.run')}>
      <Switch
        checked={state.backup}
        onCheckedChange={(on) => dispatch({ type: 'setBackup', on })}
        label={t('run.backup')}
        description={serverMode ? t('run.backupHintServer') : t('run.backupHintDesktop')}
        disabled={disabled}
      />
      <div className="flex flex-col gap-2">
        <Switch
          checked={state.batched}
          onCheckedChange={(on) => dispatch({ type: 'setBatched', on })}
          label={t('run.batched')}
          description={t('run.batchedHint', { method })}
          disabled={disabled}
        />
        {state.batched && (
          <div className="ml-12 flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <label htmlFor={sizeId} className="text-fg-muted">
                {t('run.batchSize')}
              </label>
              <Input
                id={sizeId}
                mono
                inputMode="numeric"
                value={state.batchSize}
                invalid={sizeInvalid}
                disabled={disabled}
                aria-describedby={sizeInvalid ? `${sizeId}-error` : undefined}
                onChange={(event) => dispatch({ type: 'setBatchSize', text: event.target.value })}
                className="w-28"
              />
            </div>
            {sizeInvalid && (
              <FieldError id={`${sizeId}-error`}>
                {t('run.batchSizeInvalid', { min: MIN_BULK_BATCH_SIZE, max: MAX_BULK_BATCH_SIZE })}
              </FieldError>
            )}
          </div>
        )}
      </div>
      {typedName !== null && (
        <TextField
          label={t('confirm.typeToConfirm', { ns: 'ui', text: typedName })}
          value={state.typed}
          onChange={(event) => dispatch({ type: 'setTyped', text: event.target.value })}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          mono
        />
      )}
    </Section>
  )
}
