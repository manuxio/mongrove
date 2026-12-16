import { BrowserWindow, Notification } from 'electron'
import type { EventChannel, EventPayload } from '@shared/ipc-contract'
import type { McpConfirmClosed } from '@shared/types/mcp'
import type { PromptTarget } from '../services/mcp/desktop/prompt-queue'
import type { WindowManager } from './window-manager'

type PromptChannel = 'mcp:confirmRequest' | 'mcp:clientApprovalRequest'
type ClosedChannel = 'mcp:confirmClosed' | 'mcp:clientApprovalClosed'

export interface McpPromptTargetOptions<E extends PromptChannel> {
  windows: WindowManager
  channel: E
  closedChannel: ClosedChannel
  broadcast: <C extends EventChannel>(channel: C, payload: EventPayload<C>) => void
  /** Translated notification shown when Mongrove is not in front. */
  notification: (request: EventPayload<E>) => { title: string; body: string }
}

/** The window that shows a prompt: the focused one, else any Mongrove window, else a new one. */
function targetWindow(windows: WindowManager): BrowserWindow {
  const ours = BrowserWindow.getAllWindows().filter(
    (win) => !win.isDestroyed() && windows.has(win.id)
  )
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && windows.has(focused.id)) return focused
  // A window opened just now asks for the pending prompts once its page is ready.
  return ours.at(-1) ?? windows.openWindow()
}

/**
 * Shows MCP prompts (write confirmations, new-client approvals) in the focused window and
 * brings Mongrove to the front; when it was not in front, a system notification says why
 * (clicking it opens the window).
 */
export function mcpPromptTarget<E extends PromptChannel>(
  options: McpPromptTargetOptions<E>
): PromptTarget<EventPayload<E>> {
  return {
    show(request) {
      const win = targetWindow(options.windows)
      if (win.isDestroyed()) return false
      const wasFront = win.isFocused() && win.isVisible() && !win.isMinimized()
      if (win.isMinimized()) win.restore()
      if (!win.isVisible()) win.show()
      win.focus()
      if (!wasFront) {
        win.flashFrame(true)
        win.once('focus', () => win.flashFrame(false))
        if (Notification.isSupported()) {
          const notice = new Notification({ ...options.notification(request), silent: false })
          notice.on('click', () => {
            if (win.isDestroyed()) return
            if (win.isMinimized()) win.restore()
            win.show()
            win.focus()
          })
          notice.show()
        }
      }
      if (!win.webContents.isDestroyed()) win.webContents.send(options.channel, request)
      return true
    },
    closed(id) {
      const payload: McpConfirmClosed = { id }
      options.broadcast(options.closedChannel, payload)
    }
  }
}
