import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toIpc } from '@shared/bson-serialize'
import { collectionNameError, databaseNameError } from '@shared/database-admin/names'
import { parseShellPipeline } from '@shared/database-admin/parse-pipeline'
import type {
  CreateCollectionRequest,
  NewCollectionKind,
  ValidationRules
} from '@shared/types/database-admin'
import { Button } from '../../components/ui/Button'
import { CodeEditor } from '../../components/ui/CodeEditor'
import { Dialog } from '../../components/ui/Dialog'
import { Field, FieldError } from '../../components/ui/Field'
import { InlineStatus } from '../../components/ui/InlineStatus'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { Switch } from '../../components/ui/Switch'
import { TextField } from '../../components/ui/TextField'
import { useExplorerStore } from '../explorer/store'
import { loadKeys } from '../explorer/tree-model'
import { refreshConnection, refreshDatabase } from './after-change'
import { useAdminErrorText, useParseErrorText } from './errors'
import {
  EMPTY_VALIDATION,
  ValidationFields,
  useParseValidation,
  type ValidationDraft
} from './ValidationFields'

const DEFAULT_PIPELINE = '[\n  \n]'
/** A positive integer typed as digits only (bytes, documents). */
const DIGITS = /^\d+$/

function positiveInteger(text: string): number | null {
  const trimmed = text.trim()
  if (!DIGITS.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) && value >= 1 ? value : null
}

interface Errors {
  database?: string
  collection?: string
  size?: string
  max?: string
  viewOn?: string
  pipeline?: string
  validator?: string
}

/**
 * *Create database* (`database` undefined: the database and its first collection) and
 * *Create collection* (a collection, a capped collection or a view, with optional
 * validation rules).
 */
export function CreateCollectionDialog({
  connectionId,
  database: fixedDatabase,
  onClose
}: {
  connectionId: string
  database?: string
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const newDatabase = fixedDatabase === undefined
  const [database, setDatabase] = useState('')
  const [collection, setCollection] = useState('')
  const [kind, setKind] = useState<NewCollectionKind>('collection')
  const [size, setSize] = useState('')
  const [max, setMax] = useState('')
  const [viewOn, setViewOn] = useState('')
  const [pipeline, setPipeline] = useState(DEFAULT_PIPELINE)
  const [withValidation, setWithValidation] = useState(false)
  const [validation, setValidation] = useState<ValidationDraft>(EMPTY_VALIDATION)
  const [errors, setErrors] = useState<Errors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const errorText = useAdminErrorText()
  const parseErrorText = useParseErrorText()
  const parseValidation = useParseValidation()
  const listId = useId()

  const dbName = fixedDatabase ?? database
  const contents = useExplorerStore((s) =>
    fixedDatabase === undefined
      ? undefined
      : s.contents[loadKeys.contents(connectionId, fixedDatabase)]
  )
  const sources = useMemo(() => contents?.collections.map((c) => c.name) ?? [], [contents])

  const kinds = (
    newDatabase ? (['collection', 'capped'] as const) : (['collection', 'capped', 'view'] as const)
  ).map((value) => ({ value, label: t(`create.kinds.${value}`) }))

  const build = (): CreateCollectionRequest | null => {
    const next: Errors = {}
    const nameError = (code: string | null): string | undefined => (code ? t(code) : undefined)
    if (newDatabase) next.database = nameError(databaseNameError(database))
    next.collection = nameError(collectionNameError(dbName, collection))
    const request: CreateCollectionRequest = { connectionId, database: dbName, collection, kind }
    if (kind === 'capped') {
      const bytes = positiveInteger(size)
      if (bytes === null) next.size = t('create.positiveInteger')
      else request.size = bytes
      if (max.trim() !== '') {
        const documents = positiveInteger(max)
        if (documents === null) next.max = t('create.positiveInteger')
        else request.max = documents
      }
    }
    if (kind === 'view') {
      next.viewOn = nameError(collectionNameError(dbName, viewOn))
      request.viewOn = viewOn
      const parsed = parseShellPipeline(pipeline)
      if (parsed.ok) request.pipeline = toIpc(parsed.value)
      else next.pipeline = parseErrorText(parsed.error.code, parsed.error.position)
    } else if (withValidation) {
      const parsed = parseValidation(validation)
      if (parsed.ok) request.validation = parsed.rules satisfies ValidationRules
      else next.validator = parsed.error
    }
    setErrors(next)
    return Object.values(next).some((e) => e !== undefined) ? null : request
  }

  const submit = async (): Promise<void> => {
    if (busy) return
    const request = build()
    if (!request) return
    setBusy(true)
    setFailure(null)
    try {
      await window.api.databaseAdmin.createCollection(request)
      if (newDatabase) refreshConnection(connectionId)
      else refreshDatabase(connectionId, request.database)
      onClose()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={newDatabase ? t('create.databaseTitle') : t('create.collectionTitle')}
      description={newDatabase ? undefined : fixedDatabase}
      size="md"
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {t('actions.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {newDatabase && (
          <>
            <TextField
              label={t('create.databaseName')}
              value={database}
              onChange={(e) => setDatabase(e.target.value)}
              error={errors.database}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              mono
            />
            <p className="text-ui-sm text-fg-muted">{t('create.databaseHint')}</p>
          </>
        )}
        <TextField
          label={newDatabase ? t('create.firstCollectionName') : t('create.collectionName')}
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
          error={errors.collection}
          autoFocus={!newDatabase}
          autoComplete="off"
          spellCheck={false}
          mono
        />
        <Field label={t('create.kind')}>
          {(ids) => (
            <SegmentedControl
              labelledBy={ids.labelId}
              value={kind}
              onChange={setKind}
              options={kinds}
            />
          )}
        </Field>
        {kind === 'capped' && (
          <div className="grid grid-cols-2 gap-4">
            <TextField
              label={t('create.size')}
              hint={t('create.sizeHint')}
              value={size}
              onChange={(e) => setSize(e.target.value)}
              error={errors.size}
              inputMode="numeric"
              autoComplete="off"
              mono
            />
            <TextField
              label={t('create.max')}
              hint={t('create.maxHint')}
              value={max}
              onChange={(e) => setMax(e.target.value)}
              error={errors.max}
              inputMode="numeric"
              autoComplete="off"
              mono
            />
          </div>
        )}
        {kind === 'view' && (
          <>
            <TextField
              label={t('create.viewOn')}
              value={viewOn}
              onChange={(e) => setViewOn(e.target.value)}
              error={errors.viewOn}
              list={listId}
              autoComplete="off"
              spellCheck={false}
              mono
            />
            <datalist id={listId}>
              {sources.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <Field label={t('create.pipeline')} hint={t('create.pipelineHint')}>
              {(ids) => (
                <>
                  <CodeEditor
                    id={ids.id}
                    language="shell"
                    value={pipeline}
                    onChange={setPipeline}
                    invalid={errors.pipeline !== undefined}
                    aria-describedby={ids.describedBy}
                    spellCheck={false}
                    className="h-40"
                  />
                  {errors.pipeline && <FieldError live>{errors.pipeline}</FieldError>}
                </>
              )}
            </Field>
          </>
        )}
        {kind !== 'view' && (
          <Switch
            checked={withValidation}
            onCheckedChange={setWithValidation}
            label={t('create.withValidation')}
            description={t('create.withValidationHint')}
          />
        )}
        {kind !== 'view' && withValidation && (
          <ValidationFields
            draft={validation}
            onChange={setValidation}
            error={errors.validator ?? null}
          />
        )}
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}
