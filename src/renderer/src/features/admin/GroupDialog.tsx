import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_ID_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  isGroupId,
  type AdminGroup
} from '@shared/types/auth'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { TextField } from '@renderer/components/ui/TextField'
import { useErrorText } from '../connections/error-text'
import { signInValueLabel, suggestGroupId } from './matrix'
import { ProviderNamesField } from './ProviderNames'
import { useAdminStore } from './store'

/**
 * What the dialog edits: a new group, a new group from a value received at sign-in (the
 * value becomes its first provider name; the id is suggested and can be changed), or an
 * existing managed group (rename, describe, provider names; the id never changes).
 */
export type GroupDialogTarget =
  { mode: 'new' } | { mode: 'fromSignIn'; value: string } | { mode: 'edit'; group: AdminGroup }

/** Creates a group, or renames and describes one. */
export function GroupDialog({
  target,
  onOpenChange,
  onSaved
}: {
  target: GroupDialogTarget | null
  onOpenChange: (open: boolean) => void
  onSaved: (id: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  return (
    <Dialog
      open={target !== null}
      onOpenChange={onOpenChange}
      title={
        target?.mode === 'edit'
          ? t('groupDialog.titleEdit')
          : target?.mode === 'fromSignIn'
            ? t('groupDialog.titleFromSignIn')
            : t('groupDialog.titleNew')
      }
      description={
        target?.mode === 'fromSignIn'
          ? t('groupDialog.fromSignInDescription', { value: target.value })
          : undefined
      }
      size="sm"
      layout="custom"
    >
      {target && (
        <GroupForm
          target={target}
          onDone={(id) => {
            if (id !== null) onSaved(id)
            onOpenChange(false)
          }}
        />
      )}
    </Dialog>
  )
}

function GroupForm({
  target,
  onDone
}: {
  target: GroupDialogTarget
  onDone: (savedId: string | null) => void
}): React.JSX.Element {
  const { t } = useTranslation(['admin', 'common'])
  const errorText = useErrorText()
  const saveGroup = useAdminStore((state) => state.saveGroup)
  const groups = useAdminStore((state) => state.groups)
  const editing = target.mode === 'edit' ? target.group : null
  const fixedId = editing?.id ?? null
  const signInValue = target.mode === 'fromSignIn' ? target.value : null
  // Suggested once, when the dialog opens.
  const suggested = useMemo(
    () =>
      signInValue === null
        ? ''
        : suggestGroupId(
            signInValue,
            new Set(
              useAdminStore
                .getState()
                .groups.filter((g) => g.managed)
                .map((g) => g.id)
            )
          ),
    [signInValue]
  )
  const [id, setId] = useState(fixedId ?? suggested)
  const [name, setName] = useState(
    editing?.name ??
      (signInValue === null ? '' : signInValueLabel(signInValue).slice(0, MAX_GROUP_NAME_LENGTH))
  )
  const [description, setDescription] = useState(editing?.description ?? '')
  const [providerNames, setProviderNames] = useState<string[]>(
    editing?.providerNames ?? (signInValue === null ? [] : [signInValue])
  )
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedId = id.trim()
  const idError =
    fixedId !== null
      ? undefined
      : !isGroupId(trimmedId)
        ? t('groupDialog.idInvalid')
        : groups.some((g) => g.id === trimmedId && g.managed)
          ? t('groupDialog.idExists')
          : undefined
  const nameError = name.trim() ? undefined : t('groupDialog.nameRequired')

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (idError || nameError) return
    setBusy(true)
    setError(null)
    const groupId = fixedId ?? trimmedId
    try {
      await saveGroup({
        id: groupId,
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        providerNames
      })
      onDone(groupId)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <TextField
            label={t('groupDialog.id')}
            hint={fixedId === null ? t('groupDialog.idHint') : undefined}
            value={id}
            onChange={(event) => setId(event.target.value)}
            error={touched ? idError : undefined}
            disabled={fixedId !== null}
            maxLength={MAX_GROUP_ID_LENGTH}
            mono
            spellCheck={false}
            autoCapitalize="off"
            autoFocus={fixedId === null && signInValue === null}
          />
          <TextField
            label={t('groupDialog.name')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={touched ? nameError : undefined}
            maxLength={MAX_GROUP_NAME_LENGTH}
            autoFocus={fixedId !== null || signInValue !== null}
          />
          <Field label={t('groupDialog.description')}>
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                rows={3}
                value={description}
                maxLength={MAX_GROUP_DESCRIPTION_LENGTH}
                onChange={(event) => setDescription(event.target.value)}
                className="resize-y"
              />
            )}
          </Field>
          <ProviderNamesField
            names={providerNames}
            onChange={setProviderNames}
            groups={groups}
            groupId={fixedId}
          />
        </div>
      </DialogBody>
      <DialogFooter
        start={
          <div role="status" aria-live="polite" className="min-w-0 flex-1">
            {error && <InlineStatus tone="danger">{error}</InlineStatus>}
          </div>
        }
      >
        <Button variant="subtle" onClick={() => onDone(null)}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {editing ? t('groupDialog.save') : t('groupDialog.create')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
