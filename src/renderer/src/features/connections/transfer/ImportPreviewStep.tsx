import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ImportApplyResponse,
  ImportPreview,
  ImportProblem
} from '@shared/types/connection-transfer'
import { Button } from '@renderer/components/ui/Button'
import { DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useErrorText } from '../error-text'
import {
  applyRequest,
  countChosen,
  initialChoices,
  selectAll,
  type Choices
} from './import-choices'
import { ImportPreviewItemRow } from './ImportPreviewItemRow'

export interface ImportPreviewStepProps {
  preview: ImportPreview
  onBack: () => void
  onDone: (result: ImportApplyResponse) => void
}

function useProblemText(): (problem: ImportProblem) => string {
  const { t } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  return (problem) => {
    const base = errorText({ code: problem.code, message: problem.code })
    const reason = problem.detail
      ? t('import.problemField', { reason: base, field: problem.detail })
      : base
    if (problem.line !== undefined) return t('import.problemLine', { line: problem.line, reason })
    if (problem.entry !== undefined)
      return t('import.problemEntry', { entry: problem.entry, reason })
    return reason
  }
}

/** Second step: what was found, warnings and duplicates; the user chooses what to import. */
export function ImportPreviewStep({
  preview,
  onBack,
  onDone
}: ImportPreviewStepProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  const problemText = useProblemText()
  const [choices, setChoices] = useState<Choices>(() => initialChoices(preview.items))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const chosen = countChosen(choices)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      onDone(await window.api.connectionTransfer.apply(applyRequest(preview, choices)))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  const source = t(`import.format.${preview.format}`)
  return (
    <>
      <DialogBody flush>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2.5">
            <p className="min-w-0 flex-1 break-words">
              <span className="font-medium">
                {t('import.found', { count: preview.items.length })}
              </span>
              <span className="text-fg-muted">
                {' · '}
                {preview.fileName
                  ? t('import.foundIn', { format: source, fileName: preview.fileName })
                  : source}
              </span>
            </p>
            {preview.items.length > 0 && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => setChoices(selectAll(preview.items, choices, true))}
                >
                  {t('import.selectAll')}
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => setChoices(selectAll(preview.items, choices, false))}
                >
                  {t('import.selectNone')}
                </Button>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {preview.items.length === 0 ? (
              <p className="px-4 py-6 text-center text-fg-muted">{t('import.empty')}</p>
            ) : (
              <ul aria-label={t('import.listLabel')}>
                {preview.items.map((item) => (
                  <ImportPreviewItemRow
                    key={item.index}
                    item={item}
                    choice={choices[item.index] ?? 'skip'}
                    onChange={(choice) => setChoices({ ...choices, [item.index]: choice })}
                  />
                ))}
              </ul>
            )}
            {preview.problems.length > 0 && (
              <section className="border-t border-border px-4 py-3">
                <h3 className="mb-1 font-medium">
                  {t('import.problemsTitle', { count: preview.problems.length })}
                </h3>
                <ul className="flex flex-col gap-0.5 text-ui-sm text-danger">
                  {preview.problems.map((problem, i) => (
                    <li key={i} className="break-words">
                      {problemText(problem)}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      </DialogBody>
      <DialogFooter
        start={
          error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )
        }
      >
        <Button variant="subtle" onClick={onBack} disabled={busy}>
          {t('import.back')}
        </Button>
        <Button variant="primary" onClick={() => void submit()} disabled={busy || chosen === 0}>
          {busy ? t('import.importing') : t('import.submit', { count: chosen })}
        </Button>
      </DialogFooter>
    </>
  )
}
