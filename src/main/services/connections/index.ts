import { SecretStore, type Encryptor } from '../secrets/secret-store'
import { ConnectionManager } from './connection-manager'
import { ConnectionStore } from './connection-store'

export interface ConnectionServices {
  store: ConnectionStore
  secrets: SecretStore
  manager: ConnectionManager
}

/** Creates and loads the connection services rooted in `userDataDir`. */
export async function createConnectionServices(
  userDataDir: string,
  encryptor: Encryptor
): Promise<ConnectionServices> {
  const store = new ConnectionStore(userDataDir)
  const secrets = new SecretStore(userDataDir, encryptor)
  await Promise.all([store.load(), secrets.load()])
  const manager = new ConnectionManager({ store, secrets })
  return { store, secrets, manager }
}
