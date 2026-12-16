import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { Kbd } from '@renderer/components/ui/Kbd'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { LockToggle } from '../documents/LockToggle'
import type { TabLock } from '../documents/useTabLock'
import { ShellHistoryButton } from './ShellHistoryButton'
import { ShellScriptMenu } from './ShellScriptMenu'
import { PlayIcon, StopIcon } from '../results/icons'
import type { ShellTab } from '../tabs/types'
import { MoreIcon } from './icons'
import { ShellContextSelector } from './ShellContextSelector'
import { clearConsole, type ShellStatus } from './state'
import { updateShellTab } from './store'
import type { ShellController } from './use-shell-controller'

interface ShellToolbarProps {
  tab: ShellTab
  connection: SavedConnection | undefined
  controller: ShellController
  lock: TabLock
}

const STATUS_KEYS: Record<ShellStatus, string> = {
  idle: 'status.starting',
  starting: 'status.starting',
  ready: 'status.ready',
  running: 'status.running',
  stopped: 'status.stopped',
  crashed: 'status.crashed',
  error: 'status.error'
}

/**
 * Context selector, Run all / Run selection / Run line, Stop, History, Save script ▾, the
 * lock and its time limit, the session state, the runtime version and the "…" menu
 * (mockup 07).
 */
export function ShellToolbar({
  tab,
  connection,
  controller,
  lock
}: ShellToolbarProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  const { state, runnable, requestRun } = controller
  const session = state.session
  const running = state.status === 'running'
  const timeLimit =
    session?.readOnly && session.timeLimitMs > 0
      ? t('toolbar.timeLimit', { seconds: session.timeLimitMs / 1000 })
      : null

  return (
    <div
      role="toolbar"
      aria-label={t('toolbar.label')}
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <ShellContextSelector
        connectionId={tab.connectionId}
        connection={connection}
        database={tab.database}
        disabled={!runnable}
        onChange={controller.switchDatabase}
      />
      <ToolbarGroup>
        <Button
          variant="primary"
          onClick={() => requestRun('all')}
          disabled={!runnable || state.text.trim() === ''}
          title={t('toolbar.runAllTooltip')}
        >
          <PlayIcon className="size-3.5" />
          {t('toolbar.runAll')}
          <Kbd tone="inherit">{t('toolbar.runAllShortcut')}</Kbd>
        </Button>
        <Button
          variant="ghost"
          onClick={() => requestRun('selection')}
          disabled={!runnable || !controller.hasSelection}
          title={t('toolbar.runSelectionTooltip')}
        >
          {t('toolbar.runSelection')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => requestRun('line')}
          disabled={!runnable}
          title={t('toolbar.runLineTooltip')}
        >
          {t('toolbar.runLine')}
          <Kbd>{t('toolbar.runLineShortcut')}</Kbd>
        </Button>
        {running && (
          <Button
            variant="danger-outline"
            onClick={controller.stop}
            title={t('toolbar.stopTooltip')}
          >
            <StopIcon className="size-3.5" />
            {t('toolbar.stop')}
          </Button>
        )}
      </ToolbarGroup>
      <ToolbarGroup>
        <ShellHistoryButton />
        <ShellScriptMenu
          controller={controller}
          connectionId={tab.connectionId}
          connection={connection}
        />
      </ToolbarGroup>

      <ToolbarSpacer />
      <ToolbarGroup className="gap-3">
        {timeLimit && (
          <span className="text-ui-sm text-fg-muted" title={t('toolbar.timeLimitTooltip')}>
            {timeLimit}
          </span>
        )}
        <LockToggle lock={lock} />
        <span
          role="status"
          className={`inline-flex items-center gap-1.5 text-ui-sm ${
            state.status === 'crashed' || state.status === 'error' ? 'text-danger' : 'text-fg-muted'
          } ${state.status === 'ready' ? 'sr-only' : ''}`}
        >
          {(state.status === 'starting' || running) && <SpinnerIcon className="size-3.5" />}
          {t(STATUS_KEYS[state.status])}
        </span>
        {session && (
          // The runtime version is a product version: not translated.
          <span
            className="text-ui-sm text-fg-muted"
            title={session.readOnly ? undefined : t('toolbar.noTimeLimit')}
          >
            {t('toolbar.runtime', { version: session.runtimeVersion })}
          </span>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton label={t('toolbar.more')}>
              <MoreIcon />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={MENU_CONTENT}>
              <DropdownMenu.Item
                className={MENU_ITEM}
                disabled={!session || state.status === 'starting'}
                onSelect={controller.restart}
              >
                {t('toolbar.restart')}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={MENU_ITEM}
                disabled={state.console.length === 0}
                onSelect={() => updateShellTab(controller.tabId, clearConsole)}
              >
                {t('toolbar.clearConsole')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </ToolbarGroup>
    </div>
  )
}
