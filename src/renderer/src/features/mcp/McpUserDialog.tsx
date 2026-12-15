import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CreateMcpTokenResponse } from '@shared/types/mcp'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { useIsServerMode } from '@renderer/platform/mode'
import { useErrorText } from '../connections/error-text'
import { ClientConfigSection } from './ClientConfigSection'
import { CopyButton } from './CopyButton'
import { CreatedToken } from './CreatedToken'
import { useMcpDialog } from './dialog-store'
import { GrantList } from './GrantList'
import { Section } from './Section'
import { TokenForm } from './TokenForm'
import { TokenList } from './TokenList'
import { useMcpStore } from './store'

/**
 * User menu › MCP (server mode): the endpoint, ready-to-copy client configuration, the
 * user's personal access tokens and the OAuth clients they allowed.
 */
export function McpUserDialog(): React.JSX.Element | null {
  const { t } = useTranslation('mcp')
  const serverMode = useIsServerMode()
  const { isOpen, close } = useMcpDialog()
  if (!serverMode) return null
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={t('user.title')}
      description={t('user.description')}
      closeLabel={t('user.close')}
      size="lg"
    >
      {isOpen && <McpUserBody />}
    </Dialog>
  )
}

function McpUserBody(): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const { status, tokens, grants, userState: state, userError: error, loadUser } = useMcpStore()
  const reload = loadUser

  useEffect(() => {
    void loadUser()
    return window.api.mcp.onChanged(() => void loadUser())
  }, [loadUser])
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreateMcpTokenResponse | null>(null)

  if (state === 'loading' || state === 'idle') {
    return <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('user.loading')} />
  }
  if (state === 'error' || !status) {
    return (
      <EmptyState
        icon={<AlertIcon />}
        tone="danger"
        title={t('user.loadError')}
        message={errorText(error)}
      >
        <Button onClick={() => void reload()}>{t('retry')}</Button>
      </EmptyState>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <Section
        title={t('user.endpoint')}
        description={t('user.intro')}
        actions={
          <Badge tone={status.enabled ? 'success' : 'neutral'}>
            {status.enabled ? t('user.on') : t('user.off')}
          </Badge>
        }
      >
        {!status.enabled && (
          <InlineStatus tone="warning" role="status">
            {t('user.disabled')}
          </InlineStatus>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            readOnly
            mono
            value={status.endpointUrl}
            aria-label={t('user.endpoint')}
            className="min-w-64 flex-1"
            onFocus={(event) => event.target.select()}
          />
          <CopyButton text={status.endpointUrl} label={t('user.copyEndpoint')} />
        </div>
        {!status.secure && <InlineStatus tone="neutral">{t('user.insecure')}</InlineStatus>}
      </Section>

      <ClientConfigSection endpointUrl={status.endpointUrl} token={created?.value ?? null} />

      <Section
        title={t('tokens.title')}
        description={t('tokens.description')}
        actions={
          !creating && (
            <Button
              variant="primary"
              onClick={() => {
                setCreated(null)
                setCreating(true)
              }}
            >
              {t('tokens.new')}
            </Button>
          )
        }
      >
        {created && <CreatedToken created={created} onDone={() => setCreated(null)} />}
        {creating && (
          <TokenForm
            onCancel={() => setCreating(false)}
            onCreated={(next) => {
              setCreated(next)
              setCreating(false)
              void reload()
            }}
          />
        )}
        <TokenList tokens={tokens} />
      </Section>

      <Section title={t('grants.title')} description={t('grants.description')}>
        <GrantList grants={grants} />
      </Section>
    </div>
  )
}
