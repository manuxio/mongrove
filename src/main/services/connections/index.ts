import { SecretStore, type Encryptor } from '../secrets/secret-store'
import { ConnectionManager } from './connection-manager'
import { ConnectionStore } from './connection-store'
import type { OidcBrowserProvider } from './oidc-browser'

export interface ConnectionServices {
  store: ConnectionStore
  secrets: SecretStore
  manager: ConnectionManager
}

/** Creates and loads the connection services rooted in `userDataDir`. */
export async function createConnectionServices(
  userDataDir: string,
  encryptor: Encryptor,
  oidcBrowser?: OidcBrowserProvider
): Promise<ConnectionServices> {
  const store = new ConnectionStore(userDataDir)
  const secrets = new SecretStore(userDataDir, encryptor)
  await Promise.all([store.load(), secrets.load()])
  const manager = new ConnectionManager(
    oidcBrowser ? { store, secrets, oidcBrowser } : { store, secrets }
  )
  return { store, secrets, manager }
}
