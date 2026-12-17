import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { SERVER_WS_PATH } from '@shared/server-protocol'
import { checkUpgrade } from './ws-server'

function upgradeRequest(origin?: string): IncomingMessage {
  const headers: Record<string, string> = {}
  if (origin !== undefined) headers['origin'] = origin
  return { url: SERVER_WS_PATH, headers } as unknown as IncomingMessage
}

describe('checkUpgrade', () => {
  const app = {
    config: { allowedOrigins: new Set(['https://mongrove.example.com', 'http://mongrove.lan']) },
    sessions: { touch: () => Promise.resolve(undefined), idOf: () => undefined }
  } as unknown as Parameters<typeof checkUpgrade>[0]

  it('accepts the public origin and its aliases, refuses any other', async () => {
    // Allowed origins get past the Origin check (401: no session cookie).
    expect(await checkUpgrade(app, upgradeRequest('https://mongrove.example.com'))).toEqual({
      status: 401
    })
    expect(await checkUpgrade(app, upgradeRequest('http://mongrove.lan'))).toEqual({ status: 401 })
    expect(await checkUpgrade(app, upgradeRequest('https://evil.example'))).toEqual({ status: 403 })
    expect(await checkUpgrade(app, upgradeRequest())).toEqual({ status: 403 })
  })
})
