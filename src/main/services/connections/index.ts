import { SecretStore, type Encryptor } from '../secrets/secret-store'
import { ConnectionManager } from './connection-manager'
import { ConnectionStore } from './connection-store'
import { KnownHostsStore } from './known-hosts-store'

export interface ConnectionServices {
  store: ConnectionStore
  secrets: SecretStore
  manager: ConnectionManager
  /** Trusted SSH host keys (features/ssh-host-keys.md). */
  knownHosts: KnownHostsStore
}

/** Creates and loads the connection services rooted in `userDataDir`. */
export async function createConnectionServices(
  userDataDir: string,
  encryptor: Encryptor
): Promise<ConnectionServices> {
  const store = new ConnectionStore(userDataDir)
  const secrets = new SecretStore(userDataDir, encryptor)
  const knownHosts = new KnownHostsStore(userDataDir)
  await Promise.all([store.load(), secrets.load(), knownHosts.load()])
  const manager = new ConnectionManager({ store, secrets, knownHosts })
  return { store, secrets, manager, knownHosts }
}
