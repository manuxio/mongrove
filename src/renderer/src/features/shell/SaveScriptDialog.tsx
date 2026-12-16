import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MAX_SAVED_QUERY_NAME_LENGTH,
  MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH,
  type SavedScript,
  type SavedScriptScope
} from '@shared/types/library'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { TextField } from '@renderer/components/ui/TextField'
import { useLibraryStore } from '../library/library-store'
import { replacedScript } from './scripts'

export interface SaveScriptDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connectionId: string
  connectionName: string
  code: string
  /** The script the editor came from: its name, description and scope are the defaults. */
  current: SavedScript | null
  onSaved: (script: SavedScript) => void
}

/**
 * Save script as… (features/smartshell.md, "Saved scripts"): a name, an optional description
 * and where it is offered (this connection / every connection).
 */
export function SaveScriptDialog(props: SaveScriptDialogProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('scripts.saveTitle')}
      size="sm"
      layout="custom"
    >
      {props.open && <SaveScriptForm {...props} />}
    </Dialog>
  )
}

function SaveScriptForm({
  onOpenChange,
  connectionId,
  connectionName,
  code,
  current,
  onSaved
}: SaveScriptDialogProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  const scripts = useLibraryStore((s) => s.scripts)
  const [name, setName] = useState(current?.name ?? '')
  const [scope, setScope] = useState<SavedScriptScope>(current?.scope ?? 'connection')
  /** Typed by the user; null until then (the replaced script's description is shown). */
  const [typedDescription, setTypedDescription] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const trimmed = name.trim()
  const replaced = replacedScript(scripts, trimmed, scope, connectionId)
  const description = typedDescription ?? replaced?.description ?? ''

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (trimmed === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      const saved = await window.api.library.saveScript({
        name: trimmed,
        scope,
        connectionId: scope === 'connection' ? connectionId : null,
        description: description.trim() === '' ? '' : description,
        code
      })
      onSaved(saved)
      onOpenChange(false)
    } catch {
      setError(t('scripts.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <TextField
            label={t('scripts.name')}
            value={name}
            placeholder={t('scripts.namePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            error={touched && trimmed === '' ? t('scripts.nameRequired') : undefined}
            hint={replaced ? t('scripts.replaces') : undefined}
            maxLength={MAX_SAVED_QUERY_NAME_LENGTH}
            autoComplete="off"
            autoFocus
          />
          <Field label={t('scripts.description')}>
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                value={description}
                placeholder={t('scripts.descriptionPlaceholder')}
                onChange={(event) => setTypedDescription(event.target.value)}
                maxLength={MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH}
                rows={3}
              />
            )}
          </Field>
          <Field label={t('scripts.scope')}>
            {(ids) => (
              <SegmentedControl<SavedScriptScope>
                labelledBy={ids.labelId}
                value={scope}
                onChange={setScope}
                options={[
                  {
                    value: 'connection',
                    label: t('scripts.scopeConnection', { connection: connectionName })
                  },
                  { value: 'global', label: t('scripts.scopeGlobal') }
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
          {t('scripts.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('scripts.save')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
