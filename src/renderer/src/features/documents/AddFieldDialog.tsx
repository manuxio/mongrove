import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAtPath, type DocumentPath } from '@shared/documents/paths'
import type { EditableType } from '@shared/documents/typed-values'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { TextField } from '@renderer/components/ui/TextField'
import { TypedValueInput } from './editor/TypedValueInput'

export interface AddFieldRequest {
  index: number
  /** The field (or element) the new one goes after. */
  path: DocumentPath
  /** The document as shown (with its pending changes). */
  document: Record<string, unknown>
}

interface AddFieldDialogProps {
  request: AddFieldRequest | null
  onOpenChange: (open: boolean) => void
  /** `key` is ignored for array elements. */
  onAdd: (key: string, value: unknown) => void
}

/** *Add field after…*: key (not for array elements), type and value of the new field. */
export function AddFieldDialog({
  request,
  onOpenChange,
  onAdd
}: AddFieldDialogProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const inArray = request ? Array.isArray(parentOf(request)) : false
  return (
    <Dialog
      open={request !== null}
      onOpenChange={onOpenChange}
      title={inArray ? t('addField.elementTitle') : t('addField.title')}
      size="sm"
      layout="custom"
    >
      {request && (
        <AddFieldBody
          request={request}
          inArray={inArray}
          onAdd={onAdd}
          onCancel={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  )
}

function parentOf(request: AddFieldRequest): unknown {
  const parentPath = request.path.slice(0, -1)
  return parentPath.length === 0 ? request.document : getAtPath(request.document, parentPath)
}

function AddFieldBody({
  request,
  inArray,
  onAdd,
  onCancel
}: {
  request: AddFieldRequest
  inArray: boolean
  onAdd: (key: string, value: unknown) => void
  onCancel: () => void
}): React.JSX.Element {
  const { t } = useTranslation('documents')
  const [key, setKey] = useState('')
  // Last valid value and type; `invalid` while the value text does not parse.
  const [draft, setDraft] = useState<{ value: unknown; type: EditableType }>({
    value: '',
    type: 'string'
  })
  const [invalid, setInvalid] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const parent = parentOf(request)
  const keyError = inArray
    ? null
    : key === ''
      ? t('addField.keyRequired')
      : parent !== null && typeof parent === 'object' && Object.hasOwn(parent, key)
        ? t('addField.keyExists', { key })
        : null

  const submit = (): void => {
    setSubmitted(true)
    if (keyError || invalid) return
    onAdd(key, draft.value)
  }

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          {!inArray && (
            <TextField
              label={t('addField.key')}
              value={key}
              onChange={(event) => setKey(event.target.value)}
              error={submitted && keyError ? keyError : undefined}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              mono
            />
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-fg-muted" aria-hidden="true">
              {t('addField.value')}
            </span>
            <TypedValueInput
              value={draft.value}
              type={draft.type}
              ariaLabel={t('addField.value')}
              autoFocus={inArray}
              onChange={(next) => {
                setInvalid('error' in next)
                if (!('error' in next)) setDraft(next)
              }}
            />
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={onCancel}>
          {t('addField.cancel')}
        </Button>
        <Button type="submit" variant="primary">
          {t('addField.add')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
