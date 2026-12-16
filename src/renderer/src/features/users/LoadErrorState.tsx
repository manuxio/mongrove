import { useTranslation } from 'react-i18next'
import { USERS_ERROR_CODES } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, LockIcon } from '@renderer/components/ui/icons'
import { copyText } from '@renderer/lib/clipboard'
import { useCanManageConnections } from '../access/hooks'
import { useConnectionsStore, useSavedConnection } from '../connections/store'
import type { ErrorInfo } from '../explorer/errors'
import { UsersError } from './UsersError'

interface LoadErrorStateProps {
  connectionId: string
  error: ErrorInfo
  /** The privilege that was missing, as MongoDB names it (viewUser, viewRole). */
  privilege: 'viewUser' | 'viewRole'
  /** The database the list was read from ('' = all databases). */
  database: string
  onRetry: () => void
}

/**
 * A list that could not be loaded. Missing privileges get the "Not allowed with this user"
 * state of mockup 14 (who is connected, which privilege is missing, what to do) instead of
 * the raw server error; other errors show the message and *Retry*.
 */
export function LoadErrorState({
  connectionId,
  error,
  privilege,
  database,
  onRetry
}: LoadErrorStateProps): React.JSX.Element {
  const { t } = useTranslation('users')
  const connection = useSavedConnection(connectionId)
  const canEdit = useCanManageConnections()

  if (error.code !== USERS_ERROR_CODES.notAuthorized) {
    return (
      <EmptyState icon={<AlertIcon />} tone="danger" title={t('state.errorTitle')}>
        <UsersError error={error} />
        <Button onClick={onRetry}>{t('state.retry')}</Button>
      </EmptyState>
    )
  }

  const auth = connection?.config.auth
  const user = auth && auth.mechanism !== 'none' ? (auth.username ?? '') : ''
  const where = database === '' ? t('state.anyDatabase') : database
  return (
    <EmptyState
      icon={<LockIcon />}
      title={t('state.notAllowedTitle')}
      message={
        user
          ? t('state.notAllowedAs', { user, privilege, database: where })
          : t('state.notAllowedAnonymous', { privilege, database: where })
      }
    >
      {canEdit && (
        <Button onClick={() => useConnectionsStore.getState().openManager()}>
          {t('state.editConnection')}
        </Button>
      )}
      <Button onClick={() => void copyText(error.message).catch(() => undefined)}>
        {t('state.copyError')}
      </Button>
      <Button variant="ghost" onClick={onRetry}>
        {t('state.retry')}
      </Button>
    </EmptyState>
  )
}
