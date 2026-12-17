import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { useTabsStore } from '../../features/tabs/store'
import { TabContent } from '../../features/tabs/TabContent'
import { TabStrip } from '../../features/tabs/TabStrip'
import { useShellAlignedVeil } from '../../features/environment/useShellAlignedVeil'
import { WarningBar } from '../../features/environment/WarningBar'

/** Right side: tab strip and the active tab's content. */
export function MainArea(): React.JSX.Element {
  const { t } = useTranslation('layout')
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const content = useRef<HTMLDivElement>(null)
  useShellAlignedVeil(content)

  return (
    <main
      aria-label={t('main.label')}
      data-workspace-part="main"
      className="flex min-w-0 flex-1 flex-col bg-surface"
    >
      <TabStrip />
      <WarningBar />
      {/* The scroller sits inside a fixed box: the tint veil (app/styles.css) covers the box. */}
      <div ref={content} data-workspace-part="content" className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-auto bg-surface">
          <ErrorBoundary resetKey={activeTabId}>
            <TabContent />
          </ErrorBoundary>
        </div>
      </div>
    </main>
  )
}
