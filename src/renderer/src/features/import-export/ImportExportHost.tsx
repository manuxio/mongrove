import { useEffect } from 'react'
import { useImportExportDialog } from './dialog-store'
import { ExportDialog } from './ExportDialog'
import { ImportDialog } from './ImportDialog'
import { startJobsSync } from './jobs-store'
import { JobToasts } from './JobToasts'

/**
 * The import / export dialogs (opened from menus, result views and the palette), the job
 * notifications and the jobs sync. Mount once in the app shell.
 */
export function ImportExportHost(): React.JSX.Element {
  const dialog = useImportExportDialog((s) => s.dialog)
  const close = useImportExportDialog((s) => s.close)
  useEffect(() => startJobsSync(), [])
  return (
    <>
      {dialog?.kind === 'export' && <ExportDialog dialog={dialog} onClose={close} />}
      {dialog?.kind === 'import' && <ImportDialog dialog={dialog} onClose={close} />}
      <JobToasts />
    </>
  )
}
