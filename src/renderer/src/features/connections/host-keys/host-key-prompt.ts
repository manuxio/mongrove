/**
 * SSH host key prompts (features/ssh-host-keys.md). When connecting or testing fails because
 * the SSH host's key is unknown or changed, the caller asks here; `HostKeyDialog` shows the
 * key, and the promise resolves `true` once the user trusted (or replaced) it in main, so
 * the caller retries. One prompt at a time; asking again for a key already waiting joins it.
 */
import { create } from 'zustand'
import type { SshHostKeyInfo } from '@shared/types/ssh-host-keys'

/** What the retry will do, for the button label. */
export type HostKeyAction = 'connect' | 'test'

export interface HostKeyPrompt {
  id: number
  info: SshHostKeyInfo
  action: HostKeyAction
  resolvers: ((trusted: boolean) => void)[]
}

interface HostKeyPromptState {
  /** Prompts waiting for an answer; the first one is shown. */
  queue: HostKeyPrompt[]
}

export const useHostKeyPromptStore = create<HostKeyPromptState>()(() => ({ queue: [] }))

let nextId = 1

function sameKey(a: SshHostKeyInfo, b: SshHostKeyInfo): boolean {
  return a.host === b.host && a.port === b.port && a.fingerprint === b.fingerprint
}

/** Shows the key and resolves whether the user trusted it (false: cancelled). */
export function requestHostKeyTrust(info: SshHostKeyInfo, action: HostKeyAction): Promise<boolean> {
  return new Promise((resolve) => {
    useHostKeyPromptStore.setState((state) => {
      const existing = state.queue.find((p) => sameKey(p.info, info))
      if (existing) {
        return {
          queue: state.queue.map((p) =>
            p === existing ? { ...p, resolvers: [...p.resolvers, resolve] } : p
          )
        }
      }
      return { queue: [...state.queue, { id: nextId++, info, action, resolvers: [resolve] }] }
    })
  })
}

/** Closes the shown prompt with the user's answer. */
export function answerHostKeyPrompt(id: number, trusted: boolean): void {
  const prompt = useHostKeyPromptStore.getState().queue.find((p) => p.id === id)
  if (!prompt) return
  useHostKeyPromptStore.setState((state) => ({ queue: state.queue.filter((p) => p.id !== id) }))
  for (const resolve of prompt.resolvers) resolve(trusted)
}
