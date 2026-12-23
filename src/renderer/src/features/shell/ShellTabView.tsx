import { Suspense, useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { Splitter } from '@renderer/components/ui/Splitter'
import { usePersistedSize } from '@renderer/lib/use-persisted-size'
import { SHELL_ERROR_CODES } from '@shared/types/shell'
import { useSavedConnection } from '../connections/store'
import { useTabLock } from '../documents/useTabLock'
import { useOperationErrorText } from '../query/use-query-controller'
import type { ShellTab } from '../tabs/types'
import { LazyShellEditor } from './editor/LazyShellEditor'
import { DestructiveConfirmDialog } from './DestructiveConfirmDialog'
import { ShellHistorySearch } from './ShellHistorySearch'
import { ShellOutputPanel } from './ShellOutputPanel'
import { ShellToolbar } from './ShellToolbar'
import { MIN_OUTPUT_SIZE } from './state'
import { updateShellTab } from './store'
import { useShellController, type ShellController } from './use-shell-controller'

const OUTPUT = { key: 'mongrove.layout.shell.outputHeight', initial: 320 }
const EDITOR_MIN_HEIGHT = 120
/** Toolbar, splitter and gaps, roughly. */
const CHROME_HEIGHT = 88

function useElementHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setHeight(entry.contentRect.height)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return height
}

/**
 * Content of a SmartShell tab (PROJECT.md §6, features/smartshell.md, mockup 07): toolbar,
 * editor and the resizable output panel (Console and results).
 */
export function ShellTabView({ tab }: { tab: ShellTab }): React.JSX.Element {
  const { t } = useTranslation('shell')
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const controller = useShellController(tab, connection, lock.readOnly)
  const { state } = controller

  const regionRef = useRef<HTMLDivElement>(null)
  const regionHeight = useElementHeight(regionRef)
  const [storedSize, setStoredSize] = usePersistedSize(OUTPUT.key, OUTPUT.initial, MIN_OUTPUT_SIZE)
  const max =
    regionHeight > 0 ? regionHeight - CHROME_HEIGHT - EDITOR_MIN_HEIGHT : Number.POSITIVE_INFINITY
  const wanted = state.outputSize ?? storedSize
  const size = Math.max(MIN_OUTPUT_SIZE, Math.min(wanted, Math.max(MIN_OUTPUT_SIZE, max)))
  const setSize = (next: number): void => {
    setStoredSize(next)
    updateShellTab(tab.id, (s) => ({ ...s, outputSize: Math.round(next) }))
  }

  return (
    <div
      ref={regionRef}
      role="region"
      aria-label={t('tab.label')}
      className="flex h-full min-h-0 flex-col gap-3 px-4 pt-2 pb-4"
    >
      <ShellToolbar tab={tab} connection={connection} controller={controller} lock={lock} />
      <SessionBanner controller={controller} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border">
        <Suspense fallback={<EditorLoading />}>
          <LazyShellEditor
            value={state.text}
            onChange={controller.setText}
            onRunAll={() => controller.requestRun('all')}
            onRunSelection={() => controller.requestRun('selection')}
            onRunLine={() => controller.requestRun('line')}
            onSelectionChange={controller.setHasSelection}
            onHistoryKey={controller.recallHistory}
            onHistorySearch={() => controller.setSearchOpen(true)}
            getCompletions={controller.getCompletions}
            ariaLabel={t('editor.label')}
            handleRef={controller.editorRef}
          />
        </Suspense>
      </div>
      <Splitter
        value={size}
        min={MIN_OUTPUT_SIZE}
        max={Number.isFinite(max) ? Math.max(MIN_OUTPUT_SIZE, max) : 1200}
        onChange={setSize}
        label={t('layout.resizeOutput')}
        orientation="horizontal"
        panelAfter
      />
      <ShellOutputPanel controller={controller} height={size} />
      <DestructiveConfirmDialog
        pending={controller.pending}
        connection={connection}
        onFinish={controller.finishPending}
      />
      <ShellHistorySearch
        open={controller.searchOpen}
        onOpenChange={controller.setSearchOpen}
        connectionId={tab.connectionId}
        onPick={controller.insertCode}
      />
    </div>
  )
}

function EditorLoading(): React.JSX.Element {
  const { t } = useTranslation('shell')
  return (
    <div role="status" className="flex flex-1 items-center justify-center gap-2 text-fg-muted">
      <SpinnerIcon className="size-4" />
      {t('editor.loading')}
    </div>
  )
}

/** The shell could not start, or its process is gone: the reason and a way back. */
function SessionBanner({ controller }: { controller: ShellController }): React.JSX.Element | null {
  const { t } = useTranslation('shell')
  const errorText = useOperationErrorText()
  const { state } = controller
  if (state.status === 'error' && state.startError) {
    const text = errorText(state.startError)
    // The label already says that the shell could not start: show the driver's reason.
    const reason =
      state.startError.code === SHELL_ERROR_CODES.startFailed ? state.startError.message : ''
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2"
      >
        <span className="text-danger">{t('banner.startFailed')}</span>
        <span className="min-w-0 flex-1 break-words text-fg">
          {reason || (text.detail ? `${text.title} ${text.detail}` : text.title)}
        </span>
        <Button size="sm" onClick={controller.start}>
          {t('banner.startAgain')}
        </Button>
      </div>
    )
  }
  if (state.status === 'crashed') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2"
      >
        <span className="min-w-0 flex-1 text-danger">{t('banner.crashed')}</span>
        <Button size="sm" onClick={controller.restart}>
          {t('toolbar.restart')}
        </Button>
      </div>
    )
  }
  return null
}
