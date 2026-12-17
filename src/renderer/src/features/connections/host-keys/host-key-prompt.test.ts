import { beforeEach, describe, expect, it } from 'vitest'
import type { SshHostKeyInfo } from '@shared/types/ssh-host-keys'
import { answerHostKeyPrompt, requestHostKeyTrust, useHostKeyPromptStore } from './host-key-prompt'

const KEY: SshHostKeyInfo = {
  host: 'ssh.example.test',
  port: 22,
  keyType: 'ssh-ed25519',
  fingerprint: `SHA256:${'a'.repeat(43)}`
}

beforeEach(() => {
  useHostKeyPromptStore.setState({ queue: [] })
})

describe('host key prompts', () => {
  it('queues prompts and resolves with the answer', async () => {
    const first = requestHostKeyTrust(KEY, 'connect')
    const second = requestHostKeyTrust({ ...KEY, port: 2222 }, 'test')
    const queue = useHostKeyPromptStore.getState().queue
    expect(queue.map((p) => [p.info.port, p.action])).toEqual([
      [22, 'connect'],
      [2222, 'test']
    ])
    answerHostKeyPrompt(queue[0]!.id, true)
    expect(await first).toBe(true)
    answerHostKeyPrompt(queue[1]!.id, false)
    expect(await second).toBe(false)
    expect(useHostKeyPromptStore.getState().queue).toEqual([])
  })

  it('joins a request for a key that is already waiting', async () => {
    const a = requestHostKeyTrust(KEY, 'connect')
    const b = requestHostKeyTrust(KEY, 'connect')
    const queue = useHostKeyPromptStore.getState().queue
    expect(queue).toHaveLength(1)
    answerHostKeyPrompt(queue[0]!.id, true)
    expect(await Promise.all([a, b])).toEqual([true, true])
  })
})
