import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_HISTORY_NOTE_LENGTH } from '@shared/types/history'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { Textarea } from '@renderer/components/ui/Input'

export interface NoteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  note: string
  /** An empty note removes it. */
  onSave: (note: string) => Promise<unknown>
}

/** Adds or edits the note of a history entry. */
export function NoteDialog(props: NoteDialogProps): React.JSX.Element {
  const { t } = useTranslation('history')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('note.title')}
      size="sm"
      layout="custom"
    >
      {props.open && <NoteForm {...props} />}
    </Dialog>
  )
}

function NoteForm({ onOpenChange, note, onSave }: NoteDialogProps): React.JSX.Element {
  const { t } = useTranslation('history')
  const [text, setText] = useState(note)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    setBusy(true)
    try {
      await onSave(text.trim())
      onOpenChange(false)
    } catch {
      // Kept open: the user can try again or cancel.
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <Field label={t('note.label')}>
          {(ids) => (
            <Textarea
              id={ids.id}
              rows={4}
              value={text}
              maxLength={MAX_HISTORY_NOTE_LENGTH}
              onChange={(event) => setText(event.target.value)}
              autoFocus
            />
          )}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
          {t('note.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('note.save')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
