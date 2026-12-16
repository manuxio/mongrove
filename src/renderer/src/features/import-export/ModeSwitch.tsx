import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { switchTarget, useImportExportDialog, type ImportExportDialog } from './dialog-store'

/** The Export / Import switch of the dialog header (one collection of the tree). */
export function ModeSwitch({ dialog }: { dialog: ImportExportDialog }): React.JSX.Element | null {
  const { t } = useTranslation('importExport')
  const target = switchTarget(dialog)
  if (!target) return null
  return (
    <SegmentedControl<'export' | 'import'>
      ariaLabel={t('dialog.modeLabel')}
      size="sm"
      value={dialog.kind}
      onChange={(kind) => {
        const store = useImportExportDialog.getState()
        if (kind === 'export') store.openExport({ origin: 'tree', ...target })
        else store.openImport(target)
      }}
      options={[
        { value: 'export', label: t('dialog.export') },
        { value: 'import', label: t('dialog.import') }
      ]}
    />
  )
}
