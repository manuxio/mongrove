import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedQueryScope } from '@shared/types/library'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { TextField } from '@renderer/components/ui/TextField'
import { useLibraryStore } from '../library/library-store'
import { stagesToSaved, type StageState } from './state'

export interface SavePipelineDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  database: string
  collection: string
  /** Every stage, enabled or not, with its name. */
  stages: readonly StageState[]
}

/** Save pipeline: a name and where it is available (same scopes as saved queries). */
export function SavePipelineDialog(props: SavePipelineDialogProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('save.title')}
      size="sm"
      layout="custom"
    >
      {props.open && <SavePipelineForm {...props} />}
    </Dialog>
  )
}

function SavePipelineForm({
  onOpenChange,
  database,
  collection,
  stages
}: SavePipelineDialogProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { t: tl } = useTranslation('library')
  const pipelines = useLibraryStore((s) => s.pipelines)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<SavedQueryScope>('collection')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const trimmed = name.trim()
  const replaces = pipelines.some(
    (p) =>
      p.name === trimmed &&
      p.scope === scope &&
      (scope === 'global' || (p.database === database && p.collection === collection))
  )

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (trimmed === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await window.api.library.savePipeline({
        name: trimmed,
        scope,
        database: scope === 'collection' ? database : null,
        collection: scope === 'collection' ? collection : null,
        stages: stagesToSaved(stages)
      })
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
            label={tl('save.name')}
            value={name}
            placeholder={t('save.namePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            error={touched && trimmed === '' ? tl('save.nameRequired') : undefined}
            hint={replaces ? t('save.replaces') : undefined}
            maxLength={200}
            autoComplete="off"
            autoFocus
          />
          <Field label={tl('save.scope')}>
            {(ids) => (
              <SegmentedControl<SavedQueryScope>
                labelledBy={ids.labelId}
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'collection', label: tl('save.scopeCollection', { collection }) },
                  { value: 'global', label: tl('save.scopeGlobal') }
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
          {tl('save.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {tl('save.submit')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
