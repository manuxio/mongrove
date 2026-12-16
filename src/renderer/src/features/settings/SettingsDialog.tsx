import { useEffect } from 'react'
import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogBody } from '../../components/ui/Dialog'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { AboutSection } from './AboutSection'
import { AppearanceSection } from './AppearanceSection'
import { ConnectionsSection } from './ConnectionsSection'
import { SETTINGS_SECTIONS, useSettingsDialog } from './dialog-store'
import { QueriesSection } from './QueriesSection'
import { useSettingsStore } from './settings-store'
import { ShellSection } from './ShellSection'
import { McpDesktopSection } from '../mcp/desktop/McpDesktopSection'
import { useIsServerMode } from '../../platform/mode'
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
  const serverMode = useIsServerMode()
  // The MCP server page belongs to the desktop app (server mode has Administration › MCP).
  const sections = SETTINGS_SECTIONS.filter((id) => id !== 'mcp' || !serverMode)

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
      layout="custom"
    >
      <DialogBody fixedHeight flush>
        <Tabs.Root
          value={section}
          onValueChange={(next) => {
            const found = sections.find((candidate) => candidate === next)
            if (found) setSection(found)
          }}
          orientation="vertical"
          className="flex min-h-0 min-w-0 flex-1 flex-col sm:flex-row"
        >
          <Tabs.List
            aria-label={t('nav.label')}
            className="flex shrink-0 flex-col gap-0.5 border-b border-border p-3 sm:w-56 sm:border-r sm:border-b-0"
          >
            {sections.map((id) => (
              <Tabs.Trigger
                key={id}
                value={id}
                className="rounded-control px-3 py-1.5 text-left break-words text-fg-muted hover:bg-hover hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg"
              >
                {t(`nav.${id}`)}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-5 py-4">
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
                  <Tabs.Content value="shell">
                    <ShellSection settings={settings} update={update} />
                  </Tabs.Content>
                  {!serverMode && (
                    <Tabs.Content value="mcp">
                      <McpDesktopSection />
                    </Tabs.Content>
                  )}
                  <Tabs.Content value="about">
                    <AboutSection />
                  </Tabs.Content>
                </>
              )}
            </ErrorBoundary>
          </div>
        </Tabs.Root>
      </DialogBody>
    </Dialog>
  )
}
