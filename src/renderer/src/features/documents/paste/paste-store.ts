/**
 * The open *Paste documents* dialog (one at a time, rendered by PasteDialogHost). Collection
 * tabs, their results and the explorer tree open it with the pasted or dropped text.
 */
import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'

export interface PasteRequest {
  target: CollectionRef
  /** The query tab the paste comes from (its lock applies), if any. */
  tabId?: string
  text: string
  /** Name of the dropped file, if the text comes from a file. */
  fileName?: string
  /** The dropped files are too large to paste (the dialog suggests the Import wizard). */
  tooLarge?: boolean
}

interface PasteStore {
  request: PasteRequest | null
  /** Increases at every opening, so the dialog starts afresh. */
  serial: number
  open: (request: PasteRequest) => void
  close: () => void
}

export const usePasteStore = create<PasteStore>()((set) => ({
  request: null,
  serial: 0,
  open: (request) => set((state) => ({ request, serial: state.serial + 1 })),
  close: () => set({ request: null })
}))

/** Opens the dialog. Only the collection reference of `target` is kept (a tab may be passed). */
export function openPasteDialog(request: PasteRequest): void {
  const { connectionId, database, collection } = request.target
  usePasteStore.getState().open({ ...request, target: { connectionId, database, collection } })
}
