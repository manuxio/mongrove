import { safeStorage } from 'electron'
import type { Encryptor } from './secret-store'

/**
 * `Encryptor` backed by Electron's `safeStorage` (DPAPI on Windows, Keychain on macOS,
 * libsecret/kwallet on Linux). On Linux without a keyring `safeStorage` falls back to a
 * hard-coded key ("basic_text"); that is not real protection, so it counts as unavailable.
 */
export function electronEncryptor(): Encryptor {
  return {
    isAvailable() {
      if (!safeStorage.isEncryptionAvailable()) return false
      if (process.platform === 'linux') {
        return safeStorage.getSelectedStorageBackend() !== 'basic_text'
      }
      return true
    },
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(data)
  }
}
