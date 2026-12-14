import { useEffect } from 'react'
import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../components/ui/Dialog'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { AboutSection } from './AboutSection'
import { AppearanceSection } from './AppearanceSection'
import { ConnectionsSection } from './ConnectionsSection'
import { SETTINGS_SECTIONS, useSettingsDialog } from './dialog-store'
import { QueriesSection } from './QueriesSection'
import { useSettingsStore } from './settings-store'
import { useSettingsShortcut } from './useSettingsShortcut'

/**
 * The Settings window (mockup 13): sections on the left, settings on the right. Every change
 * is saved at once and applied live. Mount once per window; it also registers Ctrl+, / Cmd+,.
 */
export function SettingsDialog(): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { isOpen, section, close, setSection } = useSettingsDialog()
  const settings = useSettingsStore((state) => state.settings)
  const update = useSettingsStore((state) => state.update)

  useSettingsShortcut()
  useEffect(() => {
    useSettingsStore.getState().ensureLoaded()
  }, [])

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={t('title')}
      size="xl"
    >
      <Tabs.Root
        value={section}
        onValueChange={(next) => {
          const found = SETTINGS_SECTIONS.find((candidate) => candidate === next)
          if (found) setSection(found)
        }}
        orientation="vertical"
        className="flex min-h-[26rem] flex-col gap-4 sm:flex-row sm:gap-6"
      >
        <Tabs.List
          aria-label={t('nav.label')}
          className="flex shrink-0 flex-col gap-0.5 sm:w-52 sm:border-r sm:border-border sm:pr-4"
        >
          {SETTINGS_SECTIONS.map((id) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="rounded-md px-3 py-1.5 text-left break-words text-fg-muted hover:bg-hover hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg"
            >
              {t(`nav.${id}`)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <div className="min-w-0 flex-1">
          <ErrorBoundary resetKey={section}>
            {settings === undefined ? (
              <p className="text-fg-muted">{t('about.loading')}</p>
            ) : (
              <>
                <Tabs.Content value="appearance">
                  <AppearanceSection settings={settings} update={update} />
                </Tabs.Content>
                <Tabs.Content value="queries">
                  <QueriesSection settings={settings} update={update} />
                </Tabs.Content>
                <Tabs.Content value="connections">
                  <ConnectionsSection settings={settings} update={update} />
                </Tabs.Content>
                <Tabs.Content value="about">
                  <AboutSection />
                </Tabs.Content>
              </>
            )}
          </ErrorBoundary>
        </div>
      </Tabs.Root>
    </Dialog>
  )
}
