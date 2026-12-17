import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_SAVED_QUERY_NAME_LENGTH } from '@shared/types/library'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { renameError, type NamedEntry } from './rename'

export interface RenameEditorProps {
  entry: NamedEntry
  /** The other entries of the same kind (saved queries, or saved pipelines). */
  siblings: readonly NamedEntry[]
  /** Saves the new (trimmed) name; rejects when it was not saved. */
  onSave: (name: string) => Promise<void>
  onDone: () => void
}

/**
 * Renames a saved query or pipeline in place, in its Load dialog. Enter saves; Escape is
 * handled by the dialog (it cancels the rename, not the dialog).
 */
export function RenameEditor({
  entry,
  siblings,
  onSave,
  onDone
}: RenameEditorProps): React.JSX.Element {
  const { t } = useTranslation('library')
  const [name, setName] = useState(entry.name)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [touched, setTouched] = useState(false)
  const problem = renameError(entry, name, siblings)

  const save = async (): Promise<void> => {
    setTouched(true)
    if (busy || problem !== null) return
    const trimmed = name.trim()
    if (trimmed === entry.name) {
      onDone()
      return
    }
    setBusy(true)
    setFailed(false)
    try {
      await onSave(trimmed)
      onDone()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const error = failed
    ? t('rename.failed')
    : touched && problem !== null
      ? t(`rename.errors.${problem}`)
      : undefined

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Field label={t('rename.label')} error={error}>
        {(ids) => (
          <Input
            id={ids.id}
            aria-describedby={ids.describedBy}
            invalid={error !== undefined}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setTouched(true)
              setFailed(false)
            }}
            maxLength={MAX_SAVED_QUERY_NAME_LENGTH}
            disabled={busy}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="subtle" onClick={onDone} disabled={busy}>
          {t('rename.cancel')}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={busy}>
          {t('rename.save')}
        </Button>
      </div>
    </form>
  )
}
