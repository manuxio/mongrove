import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field, FieldError } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import {
  buildCreateIndexShellCode,
  createIndexRequest,
  EMPTY_INDEX_FORM,
  validateIndexForm,
  type FormProblem,
  type IndexFormValues
} from './index-form'
import { IndexError } from './IndexError'

interface CreateIndexDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: CollectionRef
  /** Called after the index was created (also when the dialog was closed meanwhile). */
  onCreated: (name: string) => void
  /** Values the form starts with (an index suggestion, features/index-suggestions.md). */
  initialValues?: Partial<IndexFormValues>
}

/** *Create index*: keys, name, options and the `createIndex` command it runs. */
export function CreateIndexDialog(props: CreateIndexDialogProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('create.title')}
      description={`${props.target.database}.${props.target.collection}`}
      size="lg"
      layout="custom"
    >
      {/* Remounted on every opening: the form starts empty (or with `initialValues`). */}
      {props.open && <CreateIndexForm {...props} />}
    </Dialog>
  )
}

/** Translates a form problem (parse errors with their position, like the query fields). */
function useProblemText(): (problem: FormProblem | undefined) => string | undefined {
  const { t, i18n } = useTranslation(['indexes', 'query'])
  return (problem) => {
    if (!problem) return undefined
    const message = i18n.exists(problem.code)
      ? t(problem.code, problem.values ?? {})
      : t('query:fields.invalidSyntax')
    if (!problem.position) return message
    return t('query:fields.errorWithPosition', {
      message,
      position: t('query:fields.position', {
        line: problem.position.line,
        column: problem.position.column
      })
    })
  }
}

function CreateIndexForm({
  onOpenChange,
  target,
  onCreated,
  initialValues
}: CreateIndexDialogProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const problemText = useProblemText()
  const [values, setValues] = useState<IndexFormValues>(() => ({
    ...EMPTY_INDEX_FORM,
    ...initialValues
  }))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)

  const result = useMemo(() => validateIndexForm(values), [values])
  const errors = result.ok ? {} : result.errors
  const preview = useMemo(() => buildCreateIndexShellCode(target, values), [target, values])
  const update = (patch: Partial<IndexFormValues>): void => setValues((v) => ({ ...v, ...patch }))
  // An empty key field is only an error once the user tried to create.
  const keysError = values.keys.trim() === '' && !submitted ? undefined : errors.keys

  const submit = async (): Promise<void> => {
    setSubmitted(true)
    if (!result.ok || busy) return
    setBusy(true)
    setError(null)
    try {
      const { name } = await window.api.indexes.create(createIndexRequest(target, result.value))
      onCreated(name)
      onOpenChange(false)
    } catch (err) {
      setError(toErrorInfo(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <Field
            label={t('create.keys')}
            hint={t('create.keysHint')}
            error={problemText(keysError)}
          >
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                invalid={keysError !== undefined}
                value={values.keys}
                onChange={(event) => update({ keys: event.target.value })}
                placeholder={t('create.keysPlaceholder')}
                rows={3}
                spellCheck={false}
                autoComplete="off"
                autoFocus
                mono
              />
            )}
          </Field>
          <TextField
            label={t('create.name')}
            hint={t('create.nameHint')}
            error={problemText(errors.name)}
            value={values.name}
            onChange={(event) => update({ name: event.target.value })}
            autoComplete="off"
            spellCheck={false}
            mono
          />
          <div className="flex flex-col gap-3">
            <Switch
              checked={values.unique}
              onCheckedChange={(unique) => update({ unique })}
              label={t('create.unique')}
              description={t('create.uniqueHint')}
            />
            <Switch
              checked={values.sparse}
              onCheckedChange={(sparse) => update({ sparse })}
              label={t('create.sparse')}
              description={t('create.sparseHint')}
            />
            <Switch
              checked={values.hidden}
              onCheckedChange={(hidden) => update({ hidden })}
              label={t('create.hidden')}
              description={t('create.hiddenHint')}
            />
          </div>
          <TextField
            label={t('create.ttl')}
            hint={t('create.ttlHint')}
            error={problemText(errors.ttl)}
            value={values.ttl}
            onChange={(event) => update({ ttl: event.target.value })}
            inputMode="numeric"
            autoComplete="off"
            className="max-w-60"
            mono
          />
          <Field
            label={t('create.partialFilter')}
            hint={t('create.partialFilterHint')}
            error={problemText(errors.partialFilter)}
          >
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                invalid={errors.partialFilter !== undefined}
                value={values.partialFilter}
                onChange={(event) => update({ partialFilter: event.target.value })}
                placeholder={t('create.partialFilterPlaceholder')}
                rows={2}
                spellCheck={false}
                autoComplete="off"
                mono
              />
            )}
          </Field>
          {errors.options && <FieldError live>{problemText(errors.options)}</FieldError>}
          <div className="flex flex-col gap-1">
            <span className="text-fg-muted">{t('create.preview')}</span>
            <CodeBlock label={t('create.preview')} language="shell">
              {preview}
            </CodeBlock>
          </div>
          {error && <IndexError error={error} />}
        </div>
      </DialogBody>
      <DialogFooter
        start={
          busy ? (
            <InlineStatus tone="busy" role="status">
              {t('create.building')}
            </InlineStatus>
          ) : undefined
        }
      >
        <Button variant="subtle" onClick={() => onOpenChange(false)}>
          {t('create.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || (submitted && !result.ok)}>
          {t('create.confirm')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
