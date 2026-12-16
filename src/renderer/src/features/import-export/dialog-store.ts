import { create } from 'zustand'
import type { ExportInit } from './export-model'
import type { ImportInit } from './import-model'

/** The open import / export dialog (one at a time). */
export type ImportExportDialog =
  { kind: 'export'; init: ExportInit } | { kind: 'import'; init: ImportInit }

interface DialogState {
  dialog: ImportExportDialog | null
  openExport: (init: ExportInit) => void
  openImport: (init: ImportInit) => void
  close: () => void
}

export const useImportExportDialog = create<DialogState>()((set) => ({
  dialog: null,
  openExport: (init) => set({ dialog: { kind: 'export', init } }),
  openImport: (init) => set({ dialog: { kind: 'import', init } }),
  close: () => set({ dialog: null })
}))

/**
 * The Export / Import switch of the dialog header: offered when the dialog is about one
 * collection of the tree (the other dialog opens on the same collection).
 */
export function switchTarget(
  dialog: ImportExportDialog
): { connectionId: string; database: string; collection: string } | null {
  if (dialog.kind === 'import') {
    const { connectionId, database, collection } = dialog.init
    return database && collection ? { connectionId, database, collection } : null
  }
  const init = dialog.init
  if (init.origin !== 'tree' || !init.database || !init.collection) return null
  return { connectionId: init.connectionId, database: init.database, collection: init.collection }
}
