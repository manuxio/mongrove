import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { copyText } from '@renderer/lib/clipboard'
import { useErrorText } from '../../connections/error-text'
import { maskedToken } from './desktop-config'
import { useMcpDesktopStore } from './desktop-store'

/** The HTTP bearer token: hidden by default, show / copy / regenerate. */
export function TokenRow({
  hint,
  persistent
}: {
  hint: string
  persistent: boolean
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const rotateToken = useMcpDesktopStore((state) => state.rotateToken)
  const [shown, setShown] = useState<string | null>(null)
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null)
  const [rotating, setRotating] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // A token shown before a regeneration is no longer valid.
  const visible = shown !== null && shown.endsWith(hint) ? shown : null

  const reveal = async (): Promise<string> => {
    const token = await window.api.mcp.revealToken()
    return token
  }

  const toggle = (): void => {
    setError(null)
    if (visible) {
      setShown(null)
      return
    }
    reveal().then(setShown, setError)
  }

  const copy = (): void => {
    setError(null)
    reveal()
      .then((token) => copyText(token))
      .then(
        () => setCopied('copied'),
        () => setCopied('failed')
      )
      .finally(() => window.setTimeout(() => setCopied(null), 1500))
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-muted">{t('desktop.token.label')}</span>
        <code
          className="max-w-full truncate font-mono text-ui-sm text-fg select-text"
          aria-label={t('desktop.token.valueLabel')}
        >
          {visible ?? maskedToken(hint)}
        </code>
        <Button size="sm" variant="ghost" onClick={toggle} aria-pressed={visible !== null}>
          {visible ? t('desktop.token.hide') : t('desktop.token.show')}
        </Button>
        <Button size="sm" onClick={copy}>
          <span aria-live="polite">
            {copied === 'copied'
              ? t('copied')
              : copied === 'failed'
                ? t('copyFailed')
                : t('desktop.token.copy')}
          </span>
        </Button>
        <Button size="sm" onClick={() => setRotating(true)}>
          {t('desktop.token.regenerate')}
        </Button>
      </div>
      {!persistent && (
        <InlineStatus tone="warning">{t('desktop.token.notPersistent')}</InlineStatus>
      )}
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('desktop.saveError', { error: errorText(error) })}
        </InlineStatus>
      )}
      <ConfirmDialog
        open={rotating}
        onOpenChange={setRotating}
        title={t('desktop.token.regenerateTitle')}
        message={t('desktop.token.regenerateMessage')}
        confirmLabel={t('desktop.token.regenerate')}
        danger
        onConfirm={async () => {
          setShown(null)
          await rotateToken()
        }}
      />
    </div>
  )
}
