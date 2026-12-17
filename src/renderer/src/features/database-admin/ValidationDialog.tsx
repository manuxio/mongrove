import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import { documentToText } from '@shared/documents/json-text'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useDiscardChanges } from '../../components/ui/DiscardChanges'
import { InlineStatus } from '../../components/ui/InlineStatus'
import { useAdminAccess } from './access'
import { useAdminErrorText } from './errors'
import { ValidationFields, useParseValidation, type ValidationDraft } from './ValidationFields'

type Loaded =
  { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; previous: unknown }

/**
 * *Validation rules*: shows the collection's current validator, level and action (from
 * `listCollections`) and saves changes with `collMod`. An empty document removes the rules.
 * Read-only access and locked connections show the rules without *Save*.
 */
export function ValidationDialog({
  collection: ref,
  onClose
}: {
  collection: CollectionRef
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const access = useAdminAccess(ref.connectionId)
  const readOnly = access !== 'unlocked'
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [draft, setDraft] = useState<ValidationDraft | null>(null)
  // The rules as loaded: closing with other rules typed asks first.
  const [loadedDraft, setLoadedDraft] = useState<ValidationDraft | null>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const errorText = useAdminErrorText()
  const parseValidation = useParseValidation()

  useEffect(() => {
    let cancelled = false
    window.api.databaseAdmin.collectionOptions(ref).then(
      (options) => {
        if (cancelled) return
        const rules = options.validation
        const previous: unknown = rules ? fromIpc(rules.validator) : {}
        setLoaded({ state: 'ready', previous })
        const initial: ValidationDraft = {
          text: documentToText(previous),
          level: rules?.validationLevel ?? 'strict',
          action: rules?.validationAction ?? 'error'
        }
        setDraft(initial)
        setLoadedDraft(initial)
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ state: 'error', message: errorText(error) })
      }
    )
    return () => {
      cancelled = true
    }
    // Loaded once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const discard = useDiscardChanges({
    dirty:
      !readOnly &&
      !busy &&
      draft !== null &&
      loadedDraft !== null &&
      (draft.text !== loadedDraft.text ||
        draft.level !== loadedDraft.level ||
        draft.action !== loadedDraft.action),
    close: onClose
  })

  const save = async (): Promise<void> => {
    if (readOnly || busy || !draft || loaded.state !== 'ready') return
    const parsed = parseValidation(draft, loaded.previous)
    if (!parsed.ok) {
      setParseError(parsed.error)
      return
    }
    setParseError(null)
    setBusy(true)
    setFailure(null)
    try {
      await window.api.databaseAdmin.setValidation({ ...ref, ...parsed.rules })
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
      onOpenChange={(open) => !open && discard.requestClose()}
      title={t('validation.title')}
      description={`${ref.database}.${ref.collection}`}
      size="lg"
      onSubmit={() => void save()}
      footer={
        <>
          {readOnly && (
            <p className="mr-auto text-ui-sm text-fg-muted">
              {access === 'noAccess' ? t('validation.noAccess') : t('validation.locked')}
            </p>
          )}
          <Button variant="subtle" onClick={discard.requestClose} disabled={busy}>
            {readOnly ? t('actions.close') : t('actions.cancel')}
          </Button>
          {!readOnly && (
            <Button type="submit" variant="primary" disabled={busy || loaded.state !== 'ready'}>
              {t('actions.save')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {loaded.state === 'loading' && (
          <InlineStatus tone="busy" role="status">
            {t('validation.loading')}
          </InlineStatus>
        )}
        {loaded.state === 'error' && (
          <InlineStatus tone="danger" role="alert">
            {loaded.message}
          </InlineStatus>
        )}
        {loaded.state === 'ready' && draft && (
          <>
            <p className="text-fg-muted">{t('validation.hint')}</p>
            <ValidationFields
              draft={draft}
              onChange={setDraft}
              error={parseError}
              readOnly={readOnly}
            />
          </>
        )}
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
        {discard.confirmDialog}
      </div>
    </Dialog>
  )
}
