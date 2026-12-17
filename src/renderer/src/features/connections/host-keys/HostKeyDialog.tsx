import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SshHostKeyInfo } from '@shared/types/ssh-host-keys'
import { isIpcError } from '@shared/types/ipc'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useCanManageConnections } from '../../access/hooks'
import { answerHostKeyPrompt, useHostKeyPromptStore, type HostKeyPrompt } from './host-key-prompt'

/**
 * Asks the user to trust an unknown SSH host key, or warns that a trusted key changed and
 * offers to replace it after an explicit confirmation (features/ssh-host-keys.md). Users
 * who may not manage connections (server mode, not an admin) only see the key and are asked
 * to contact an administrator.
 */
export function HostKeyDialog(): React.JSX.Element | null {
  const prompt = useHostKeyPromptStore((s) => s.queue[0])
  if (!prompt) return null
  return <HostKeyPromptView key={prompt.id} prompt={prompt} />
}

function HostKeyPromptView({ prompt }: { prompt: HostKeyPrompt }): React.JSX.Element {
  const { t, i18n } = useTranslation('connections')
  const canTrust = useCanManageConnections()
  const checkboxId = useId()
  const { info, action } = prompt
  const changed = info.knownFingerprint !== undefined
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = (trusted: boolean): void => answerHostKeyPrompt(prompt.id, trusted)

  const trust = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.api.sshHostKeys.trust({
        host: info.host,
        port: info.port,
        keyType: info.keyType,
        fingerprint: info.fingerprint,
        ...(changed ? { replace: true } : {})
      })
      close(true)
    } catch (err) {
      setBusy(false)
      setError(
        isIpcError(err) && i18n.exists(err.code) ? i18n.t(err.code) : t('hostKey.trustFailed')
      )
    }
  }

  const address = `${info.host}:${info.port}`
  let footer: React.JSX.Element
  if (!canTrust) {
    footer = (
      <Button variant="primary" onClick={() => close(false)} autoFocus>
        {t('hostKey.close')}
      </Button>
    )
  } else if (changed) {
    footer = (
      <>
        <Button variant="subtle" onClick={() => close(false)} autoFocus>
          {t('hostKey.cancel')}
        </Button>
        <Button variant="danger" disabled={!confirmed || busy} onClick={() => void trust()}>
          {t(action === 'test' ? 'hostKey.replaceAndTest' : 'hostKey.replaceAndConnect')}
        </Button>
      </>
    )
  } else {
    footer = (
      <>
        <Button variant="subtle" onClick={() => close(false)}>
          {t('hostKey.cancel')}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void trust()} autoFocus>
          {t(action === 'test' ? 'hostKey.trustAndTest' : 'hostKey.trustAndConnect')}
        </Button>
      </>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close(false)
      }}
      title={changed ? t('hostKey.changedTitle') : t('hostKey.unknownTitle')}
      size="md"
      footer={footer}
    >
      <div className="flex flex-col gap-4">
        {changed ? (
          <div role="alert" className="flex flex-col gap-2 rounded border border-danger/60 p-3">
            <p className="font-semibold break-words text-danger">
              {t('hostKey.changedWarning', { address })}
            </p>
            <p className="break-words">{t('hostKey.changedExplanation')}</p>
          </div>
        ) : (
          <p className="break-words">{t('hostKey.unknownMessage', { address })}</p>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          {changed && (
            <KeyRows
              label={t('hostKey.trustedKey')}
              keyType={info.knownKeyType ?? ''}
              fingerprint={info.knownFingerprint ?? ''}
            />
          )}
          <KeyRows
            label={changed ? t('hostKey.presentedKey') : t('hostKey.key')}
            keyType={info.keyType}
            fingerprint={info.fingerprint}
          />
        </dl>
        {!canTrust ? (
          <InlineStatus tone="warning">{t('hostKey.askAdmin')}</InlineStatus>
        ) : changed ? (
          <div className="flex items-start gap-2">
            <input
              id={checkboxId}
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-accent"
            />
            <label htmlFor={checkboxId} className="break-words">
              {t('hostKey.confirmReplace')}
            </label>
          </div>
        ) : (
          <p className="text-ui-sm break-words text-fg-muted">{t('hostKey.verifyHint')}</p>
        )}
        {error && (
          <InlineStatus tone="danger" role="alert">
            {error}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}

function KeyRows({
  label,
  keyType,
  fingerprint
}: Pick<SshHostKeyInfo, 'keyType' | 'fingerprint'> & { label: string }): React.JSX.Element {
  return (
    <>
      <dt className="col-span-2 mt-1 font-semibold first:mt-0">{label}</dt>
      {/* Key types are technical names (ssh-ed25519): not translated. */}
      <dd className="text-fg-muted">{keyType}</dd>
      <dd className="font-mono text-ui-sm break-all select-text">{fingerprint}</dd>
    </>
  )
}
