import { useTranslation } from 'react-i18next'
import { parseUnauthorizedMessage } from '@shared/query/unauthorized'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { LockIcon } from '@renderer/components/ui/icons'
import { copyText } from '@renderer/lib/clipboard'
import { useCanManageConnections } from '../access/hooks'
import { useConnectionsStore, useSavedConnection } from '../connections/store'
import { Code, nodePlaceholders, withNodes } from './rich-text'

interface NotAllowedStateProps {
  connectionId: string
  /** The server message of the authorization error (kept as details). */
  message: string
  children?: React.ReactNode
}

const NAMES = ['user', 'command', 'database'] as const

/**
 * "Not allowed with this user" (mockup 14, features/error-states.md): who is signed in, what
 * the server refused and where, what to do; the server message stays available.
 */
export function NotAllowedState({
  connectionId,
  message,
  children
}: NotAllowedStateProps): React.JSX.Element {
  const { t } = useTranslation('states')
  const connection = useSavedConnection(connectionId)
  const canEdit = useCanManageConnections()
  const info = parseUnauthorizedMessage(message)
  const auth = connection?.config.auth
  const user = auth && auth.mechanism !== 'none' ? (auth.username ?? '') : ''

  const placeholders = nodePlaceholders(NAMES)
  let text: string
  if (user) {
    text = info.command
      ? info.database
        ? t('notAllowed.userCommand', placeholders)
        : t('notAllowed.userCommandAnyDb', placeholders)
      : t('notAllowed.user', placeholders)
  } else {
    text = info.command
      ? t('notAllowed.anonymousCommand', placeholders)
      : t('notAllowed.anonymous', placeholders)
  }
  const body = withNodes(text, {
    user: <Code>{user}</Code>,
    command: <Code>{info.command}</Code>,
    database: <Code>{info.database}</Code>
  })

  return (
    <div role="alert" className="h-full">
      <EmptyState icon={<LockIcon />} title={t('notAllowed.title')} message={body}>
        {canEdit && (
          <Button onClick={() => useConnectionsStore.getState().openManager()}>
            {t('notAllowed.editConnection')}
          </Button>
        )}
        <Button onClick={() => void copyText(message).catch(() => undefined)}>
          {t('notAllowed.copyError')}
        </Button>
        {children}
        {message && (
          <div className="w-full">
            <CodeBlock label={t('notAllowed.serverMessage')}>{message}</CodeBlock>
          </div>
        )}
      </EmptyState>
    </div>
  )
}
