import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useIsServerMode } from '@renderer/platform/mode'
import {
  defaultFileName,
  isMultiFile,
  isZipped,
  saveDialogFormat,
  type ExportDraft,
  type ExportInit,
  type MultiTarget
} from './export-model'

/** Step 3: a file, a folder or a zip (desktop); a download (server mode). */
export function ExportDestinationStep({
  init,
  draft,
  onChange
}: {
  init: ExportInit
  draft: ExportDraft
  onChange: (draft: ExportDraft) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const serverMode = useIsServerMode()
  const multi = isMultiFile(init, draft)
  const zipped = isZipped(init, draft)

  if (serverMode) {
    return (
      <InlineStatus tone="neutral">
        {multi
          ? t('destination.downloadZip')
          : zipped
            ? t('destination.downloadZipped')
            : t('destination.download')}
      </InlineStatus>
    )
  }

  const choose = async (): Promise<void> => {
    const path =
      multi && draft.multiTarget === 'folder'
        ? await window.api.dialog.openDirectory()
        : await window.api.dialog.saveFile({
            defaultName: defaultFileName(init, draft),
            format: saveDialogFormat(init, draft)
          })
    if (path) onChange({ ...draft, path })
  }

  return (
    <div className="flex flex-col gap-4">
      {multi && (
        <div className="flex flex-col gap-1">
          <SegmentedControl<MultiTarget>
            ariaLabel={t('destination.layoutLabel')}
            value={draft.multiTarget}
            onChange={(multiTarget) => onChange({ ...draft, multiTarget, path: null })}
            options={[
              { value: 'folder', label: t('destination.folder') },
              { value: 'zip', label: t('destination.zip') }
            ]}
          />
          <p className="text-ui-sm text-fg-muted">{t('destination.layoutHint')}</p>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button variant="secondary" onClick={() => void choose()}>
          {multi && draft.multiTarget === 'folder'
            ? t('destination.chooseFolder')
            : t('destination.chooseFile')}
        </Button>
        {draft.path ? (
          <span className="min-w-0 font-mono break-all">{draft.path}</span>
        ) : (
          <span className="text-fg-muted">{t('destination.none')}</span>
        )}
      </div>
      {draft.format === 'bson' && draft.options.metadata && !multi && (
        <p className="text-ui-sm text-fg-muted">
          {zipped ? t('destination.metadataInZip') : t('destination.metadataNext')}
        </p>
      )}
      {zipped && !(draft.format === 'bson' && draft.options.metadata) && (
        <p className="text-ui-sm text-fg-muted">{t('destination.zipped')}</p>
      )}
    </div>
  )
}
