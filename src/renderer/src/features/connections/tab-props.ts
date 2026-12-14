import type {
  ConnectionConfig,
  ConnectionSecretsPatch,
  SecretFlags,
  SecretName
} from '@shared/types/connection'
import type { ValidationErrors } from './draft'

/** Props shared by the tabs of the connection dialog. */
export interface ConnectionTabProps {
  config: ConnectionConfig
  onChange: (update: (config: ConnectionConfig) => ConnectionConfig) => void
  /** i18n keys (namespace `connections`) of the visible validation errors. */
  errors: ValidationErrors
  secrets: ConnectionSecretsPatch
  stored: SecretFlags
  /** A string sets the secret, null clears it, undefined keeps the stored value. */
  onSecretChange: (name: SecretName, value: string | null | undefined) => void
}
