import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Dialog, DIALOG_TAB, DIALOG_TAB_LIST } from '@renderer/components/ui/Dialog'
import { ErrorBoundary } from '@renderer/components/ui/ErrorBoundary'
import { ConnectionManagerPanel } from '../connections/ConnectionManager'
import { useCanAdminister } from '../access/hooks'
import { AccessSection } from './AccessSection'
import { ADMIN_SECTIONS, useAdminDialog } from './dialog-store'
import { GroupsSection } from './GroupsSection'
import { UnreadableSecretsNotice } from './UnreadableSecretsNotice'
import { McpAdminSection } from '../mcp/McpAdminSection'

/**
 * Administration (server mode, admins): Access (users and the access matrix), Groups
 * (groups and their members), Connections (the full connection manager) and MCP (the MCP
 * switch, connections exposed, tokens and activity). Opened from the user menu.
 */
export function AdminDialog(): React.JSX.Element | null {
  const { t } = useTranslation('admin')
  const allowed = useCanAdminister()
  const { isOpen, section, close, setSection } = useAdminDialog()
  if (!allowed) return null
  const open = isOpen

  return (
    <ConnectionManagerPanel active={open && section === 'connections'} onConnected={close}>
      {({ headerActions, body, dialogs, guard }) => (
        <>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (!next) guard(close)
            }}
            title={t('title')}
            closeLabel={t('close')}
            size="full"
            layout="custom"
            headerActions={section === 'connections' ? headerActions : undefined}
          >
            <Tabs.Root
              value={section}
              onValueChange={(next) => {
                const found = ADMIN_SECTIONS.find((candidate) => candidate === next)
                if (found) guard(() => setSection(found))
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <Tabs.List aria-label={t('sections.label')} className={DIALOG_TAB_LIST}>
                {ADMIN_SECTIONS.map((id) => (
                  <Tabs.Trigger key={id} value={id} className={DIALOG_TAB}>
                    {t(`sections.${id}`)}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              <UnreadableSecretsNotice refreshKey={section} />
              <Tabs.Content
                value="access"
                className="flex min-h-0 flex-1 flex-col focus-visible:outline-none"
              >
                <ErrorBoundary>
                  <AccessSection />
                </ErrorBoundary>
              </Tabs.Content>
              <Tabs.Content
                value="groups"
                className="flex min-h-0 flex-1 flex-col focus-visible:outline-none"
              >
                <ErrorBoundary>
                  <GroupsSection />
                </ErrorBoundary>
              </Tabs.Content>
              <Tabs.Content
                value="connections"
                className="flex min-h-0 flex-1 flex-col focus-visible:outline-none"
              >
                {body}
              </Tabs.Content>
              <Tabs.Content
                value="mcp"
                className="flex min-h-0 flex-1 flex-col focus-visible:outline-none"
              >
                <ErrorBoundary>
                  <McpAdminSection />
                </ErrorBoundary>
              </Tabs.Content>
            </Tabs.Root>
          </Dialog>
          {dialogs}
        </>
      )}
    </ConnectionManagerPanel>
  )
}
