import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { useImportExportDialog } from './dialog-store'
import type { ExportInit } from './export-model'

/**
 * *Export…* of a result view (query tab, aggregation editor, SmartShell result): opens the
 * export dialog on the result. Disabled while there is no result.
 */
export function ExportResultButton({ init }: { init: ExportInit | null }): React.JSX.Element {
  const { t } = useTranslation('importExport')
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={!init}
      title={t('resultButton.tooltip')}
      onClick={() => init && useImportExportDialog.getState().openExport(init)}
    >
      {t('resultButton.label')}
    </Button>
  )
}
