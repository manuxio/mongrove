import { useCallback, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { parsePipelineText } from '@shared/aggregation/pipeline'
import { Button } from '@renderer/components/ui/Button'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import {
  useCloseGuard,
  useDiscardChanges,
  useRegisterCloseGuard,
  type CloseGuard
} from '@renderer/components/ui/DiscardChanges'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useParseErrorText } from '../query/ShellField'
import { stagesFromTexts, type StageState } from './state'

export interface PastePipelineDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Replaces the pipeline, or appends the pasted stages to it. */
  onPaste: (stages: StageState[], mode: 'replace' | 'append') => void
}

/**
 * Paste pipeline: the user pastes a pipeline (shell syntax or Extended JSON: an array of
 * stages or one stage) into the field; it is checked live, then replaces or extends the
 * tab's pipeline. A field rather than reading the clipboard: it works the same in the
 * desktop app and in the browser (server mode) without clipboard permissions.
 */
export function PastePipelineDialog(props: PastePipelineDialogProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  // Closing with a pasted pipeline asks first (features/aggregation-editor.md).
  const { guardRef, onOpenChange } = useCloseGuard(props.onOpenChange)
  return (
    <Dialog
      open={props.open}
      onOpenChange={onOpenChange}
      title={t('paste.title')}
      size="lg"
      layout="custom"
    >
      {props.open && <PasteForm {...props} closeGuardRef={guardRef} />}
    </Dialog>
  )
}

function PasteForm({
  onOpenChange,
  onPaste,
  closeGuardRef
}: PastePipelineDialogProps & { closeGuardRef: RefObject<CloseGuard | null> }): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const [text, setText] = useState('')
  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  const discard = useDiscardChanges({ dirty: text.trim() !== '', close })
  useRegisterCloseGuard(closeGuardRef, discard.guard)
  const errorText = useParseErrorText()
  const result = useMemo(() => (text.trim() === '' ? null : parsePipelineText(text)), [text])
  const message = result && !result.ok ? errorText(result) : null

  const apply = (mode: 'replace' | 'append'): void => {
    if (!result?.ok) return
    onPaste(stagesFromTexts(result.stages), mode)
    onOpenChange(false)
  }

  return (
    <DialogForm onSubmit={() => apply('replace')}>
      <DialogBody>
        <div className="flex flex-col gap-3">
          <p className="text-fg-muted">{t('paste.message')}</p>
          <CodeEditor
            aria-label={t('paste.field')}
            value={text}
            onChange={setText}
            language="shell"
            invalid={!!message}
            placeholder={t('paste.placeholder')}
            autoFocus
            className="h-72"
          />
          {message ? (
            <InlineStatus tone="danger" role="status">
              {message}
            </InlineStatus>
          ) : result?.ok ? (
            <InlineStatus tone="success" role="status">
              {t('paste.valid', { count: result.stages.length })}
            </InlineStatus>
          ) : null}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={discard.requestClose}>
          {t('paste.cancel')}
        </Button>
        <Button disabled={!result?.ok} onClick={() => apply('append')}>
          {t('paste.append')}
        </Button>
        <Button type="submit" variant="primary" disabled={!result?.ok}>
          {t('paste.replace')}
        </Button>
      </DialogFooter>
      {discard.confirmDialog}
    </DialogForm>
  )
}
