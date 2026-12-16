import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedQuery, SavedQueryScope } from '@shared/types/library'
import type { QueryText } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { TextField } from '@renderer/components/ui/TextField'
import { useLibraryStore } from './library-store'

export interface SaveQueryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Collection the query belongs to (collection scope). */
  database: string
  collection: string
  query: QueryText
  /** Called with the saved query (e.g. to star a history entry). */
  onSaved?: (saved: SavedQuery) => void
}

/** Save query (features/saved-queries.md): a name and where it is available. */
export function SaveQueryDialog(props: SaveQueryDialogProps): React.JSX.Element {
  const { t } = useTranslation('library')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('save.title')}
      size="sm"
      layout="custom"
    >
      {props.open && <SaveQueryForm {...props} />}
    </Dialog>
  )
}

function SaveQueryForm({
  onOpenChange,
  database,
  collection,
  query,
  onSaved
}: SaveQueryDialogProps): React.JSX.Element {
  const { t } = useTranslation('library')
  const queries = useLibraryStore((s) => s.queries)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<SavedQueryScope>('collection')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const trimmed = name.trim()
  const replaces = queries.some(
    (q) =>
      q.name === trimmed &&
      q.scope === scope &&
      (scope === 'global' || (q.database === database && q.collection === collection))
  )

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (trimmed === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      const saved = await window.api.library.save({
        name: trimmed,
        scope,
        database: scope === 'collection' ? database : null,
        collection: scope === 'collection' ? collection : null,
        query
      })
      onSaved?.(saved)
      onOpenChange(false)
    } catch {
      setError(t('save.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <TextField
            label={t('save.name')}
            value={name}
            placeholder={t('save.namePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            error={touched && trimmed === '' ? t('save.nameRequired') : undefined}
            hint={replaces ? t('save.replaces') : undefined}
            maxLength={200}
            autoComplete="off"
            autoFocus
          />
          <Field label={t('save.scope')}>
            {(ids) => (
              <SegmentedControl<SavedQueryScope>
                labelledBy={ids.labelId}
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'collection', label: t('save.scopeCollection', { collection }) },
                  { value: 'global', label: t('save.scopeGlobal') }
                ]}
              />
            )}
          </Field>
          {error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
          {t('save.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('save.submit')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
