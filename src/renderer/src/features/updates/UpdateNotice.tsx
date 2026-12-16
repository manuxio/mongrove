import { useEffect } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { useIsServerMode } from '@renderer/platform/mode'
import { ReleaseNotesDialog } from './ReleaseNotesDialog'
import { downloadUrl, noticeRelease, useUpdatesStore } from './updates-store'

/**
 * Status bar: "Mongrove 0.4.0 is available" with What's new / Download / Skip this version
 * (features/update-check.md). Desktop only; nothing is downloaded by Mongrove: Download opens
 * the installer (or the release page) in the system browser.
 */
export function UpdateNotice(): React.JSX.Element | null {
  const { t } = useTranslation(['updates', 'layout'])
  const serverMode = useIsServerMode()
  const status = useUpdatesStore((state) => state.status)
  const skip = useUpdatesStore((state) => state.skip)
  const setNotesOpen = useUpdatesStore((state) => state.setNotesOpen)

  useEffect(() => {
    if (!serverMode) useUpdatesStore.getState().init()
  }, [serverMode])

  if (serverMode) return null
  const release = noticeRelease(status)
  // The notes dialog is always mounted: Settings › About opens it too.
  if (!release) return <ReleaseNotesDialog />
  const label = t('notice.available', { app: t('layout:appName'), version: release.version })

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          className="flex items-center gap-1.5 rounded-control px-1.5 font-medium text-accent-text hover:bg-hover"
          aria-label={t('notice.menuLabel', { status: label })}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
          {label}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content side="top" align="start" sideOffset={4} className={MENU_CONTENT}>
            <DropdownMenu.Item className={MENU_ITEM} onSelect={() => setNotesOpen(true)}>
              {t('notice.whatsNew')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={MENU_ITEM} asChild>
              {/* https only, checked by main; links open in the system browser. */}
              <a href={downloadUrl(release)} target="_blank" rel="noopener noreferrer">
                {t('notice.download')}
              </a>
            </DropdownMenu.Item>
            <DropdownMenu.Separator className={MENU_SEPARATOR} />
            <DropdownMenu.Item className={MENU_ITEM} onSelect={() => void skip(release.version)}>
              {t('notice.skip')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ReleaseNotesDialog />
    </>
  )
}
