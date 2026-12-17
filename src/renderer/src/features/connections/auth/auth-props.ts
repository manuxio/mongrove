import type { AuthConfig } from '@shared/types/connection'
import type { ConnectionTabProps } from '../tab-props'

/** Props of the per-mechanism field groups of the Authentication tab. */
export interface AuthFieldsProps extends ConnectionTabProps {
  /** Merges a change into `config.auth`. */
  setAuth: (patch: Partial<AuthConfig>) => void
}
