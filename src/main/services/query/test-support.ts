/**
 * Test helpers for the explorer and query services: a `ClientProvider` backed by a
 * mongodb-memory-server instance. Not imported by production code.
 */
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import type { ConnectionConfig } from '@shared/types/connection'
import { IpcRequestError } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'

export const TEST_CONNECTION_ID = 'conn-1'

export function testConnectionConfig(overrides: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return {
    id: TEST_CONNECTION_ID,
    name: 'Test',
    kind: 'direct',
    hosts: [{ host: '127.0.0.1', port: 27017 }],
    auth: { mechanism: 'none' },
    tls: { enabled: false, allowInvalidCertificates: false, allowInvalidHostnames: false },
    ssh: { enabled: false, host: '', port: 22, username: '', auth: 'password' },
    readPreference: 'primary',
    appearance: {
      environment: 'none',
      color: null,
      workspaceColor: { style: 'none', strength: 12 },
      warningBar: { enabled: false, title: '', message: '' },
      warningBarColor: 'environment',
      readOnlyByDefault: false,
      typedConfirmation: false
    },
    createdAt: '2024-01-01T00:00:00.000Z',
    ...overrides
  }
}

export class FakeClientProvider implements ClientProvider {
  config: ConnectionConfig = testConnectionConfig()

  constructor(readonly client: MongoClient) {}

  getClient(connectionId: string): MongoClient {
    if (connectionId !== TEST_CONNECTION_ID) {
      throw new IpcRequestError('errors:connection.notConnected', 'Not connected')
    }
    return this.client
  }

  getConfig(connectionId: string): ConnectionConfig {
    this.getClient(connectionId)
    return this.config
  }
}

export interface TestServer {
  server: MongoMemoryServer
  client: MongoClient
  provider: FakeClientProvider
  stop(): Promise<void>
}

/** `args`: extra mongod arguments, e.g. `--setParameter enableTestCommands=1` for fail points. */
export async function startTestServer(options: { args?: string[] } = {}): Promise<TestServer> {
  const server = await MongoMemoryServer.create(
    options.args ? { instance: { args: options.args } } : undefined
  )
  const client = await MongoClient.connect(server.getUri())
  const provider = new FakeClientProvider(client)
  return {
    server,
    client,
    provider,
    async stop() {
      await client.close()
      await server.stop()
    }
  }
}
