import { IPC } from '@shared/ipc-contract'
import type {
  AddRecentTabsRequest,
  RecentConnectionTabs,
  RecentTabsRequest,
  TabSnapshot,
  WindowSession
} from '@shared/types/session'
import {
  MAX_ID_LENGTH,
  MAX_RECENT_TABS_PER_CONNECTION,
  sanitizeTabSnapshots,
  sanitizeWindowSession
} from '../services/session/session-validation'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'
import { senderWindowId, type WindowRegistry } from './windows'

/** What the session IPC needs from the session service. */
export interface SessionStore {
  getSession(windowId: number): WindowSession | null
  save(windowId: number, session: WindowSession): boolean
  getRecentTabs(connectionId: string): RecentConnectionTabs | null
  addRecentTabs(connectionId: string, tabs: TabSnapshot[], activeTabId: string | null): void
  clearRecentTabs(connectionId: string): void
}

export function validateWindowSession(raw: unknown): WindowSession {
  const session = sanitizeWindowSession(raw)
  if (session === null) throw invalidRequest('Invalid window session')
  return session
}

export function validateRecentTabsRequest(raw: unknown): RecentTabsRequest {
  return { connectionId: requireName(plainObjectRequest(raw), 'connectionId') }
}

export function validateAddRecentTabsRequest(raw: unknown): AddRecentTabsRequest {
  const request = plainObjectRequest(raw)
  const connectionId = requireName(request, 'connectionId')
  const rawTabs = request['tabs']
  const tabs =
    Array.isArray(rawTabs) && rawTabs.length <= MAX_RECENT_TABS_PER_CONNECTION
      ? sanitizeTabSnapshots(rawTabs)
      : null
  if (tabs === null) throw invalidRequest('tabs must be a valid list of tab snapshots')
  const activeTabId = request['activeTabId'] ?? null
  if (
    activeTabId !== null &&
    (typeof activeTabId !== 'string' ||
      activeTabId.length === 0 ||
      activeTabId.length > MAX_ID_LENGTH)
  ) {
    throw invalidRequest('activeTabId must be a non-empty string or null')
  }
  return { connectionId, tabs, activeTabId }
}

export interface SessionIpcDependencies {
  windows: WindowRegistry
  sessions: SessionStore
}

export function registerSessionIpc(
  registrar: IpcRegistrar,
  { windows, sessions }: SessionIpcDependencies
): void {
  registrar.handle(
    IPC.session.load,
    (_request, event) => sessions.getSession(senderWindowId(event, windows)),
    noRequest
  )
  registrar.handle(
    IPC.session.save,
    (session, event) => {
      if (!sessions.save(senderWindowId(event, windows), session)) {
        throw invalidRequest('Unknown window')
      }
    },
    validateWindowSession
  )
  registrar.handle(
    IPC.session.recentTabs,
    ({ connectionId }) => sessions.getRecentTabs(connectionId),
    validateRecentTabsRequest
  )
  registrar.handle(
    IPC.session.addRecentTabs,
    ({ connectionId, tabs, activeTabId }) =>
      sessions.addRecentTabs(connectionId, tabs, activeTabId),
    validateAddRecentTabsRequest
  )
  registrar.handle(
    IPC.session.clearRecentTabs,
    ({ connectionId }) => sessions.clearRecentTabs(connectionId),
    validateRecentTabsRequest
  )
}
