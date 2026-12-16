import { PasteDialog } from './PasteDialog'
import { usePasteStore } from './paste-store'

/** Renders the open *Paste documents* dialog, if any (mounted once, in App). */
export function PasteDialogHost(): React.JSX.Element | null {
  const request = usePasteStore((s) => s.request)
  const serial = usePasteStore((s) => s.serial)
  const close = usePasteStore((s) => s.close)
  if (!request) return null
  return <PasteDialog key={serial} request={request} onClose={close} />
}
