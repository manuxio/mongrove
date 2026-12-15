/**
 * Pure helpers of the write-confirmation dialog (features/mcp-server.md, "Write
 * confirmation"): the queue of pending requests and the countdown.
 */
import { ENVIRONMENT_BAR_COLORS } from '@shared/connections/warning-bar-color'
import { MCP_CONFIRM_TIMEOUT_MS, type McpConfirmRequest } from '@shared/types/mcp'

/** Adds a request at the end of the queue (a repeated id replaces nothing). */
export function enqueueRequest(
  queue: readonly McpConfirmRequest[],
  request: McpConfirmRequest
): McpConfirmRequest[] {
  if (queue.some((item) => item.id === request.id)) return [...queue]
  return [...queue, request]
}

export function removeRequest(
  queue: readonly McpConfirmRequest[],
  id: string
): McpConfirmRequest[] {
  return queue.filter((item) => item.id !== id)
}

/** Milliseconds left before the server denies the request (never negative). */
export function remainingMs(expiresAt: string, now: number): number {
  const deadline = Date.parse(expiresAt)
  if (Number.isNaN(deadline)) return 0
  return Math.max(0, deadline - now)
}

/** `m:ss`, rounded up so the dialog shows 0:00 only when the time is over. */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

/** Width of the shrinking bar, 0 to 1. */
export function countdownFraction(ms: number, total: number = MCP_CONFIRM_TIMEOUT_MS): number {
  if (total <= 0) return 0
  return Math.min(1, Math.max(0, ms / total))
}

/** Top border: the connection colour, or the environment's colour when it has none. */
export function confirmAccentColor(
  request: Pick<McpConfirmRequest, 'color' | 'environment'>
): string {
  return request.color ?? ENVIRONMENT_BAR_COLORS[request.environment]
}
