import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpDesktopStatus } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { copyText } from '@renderer/lib/clipboard'
import { CopyIcon } from '../icons'
import { Section } from '../Section'
import {
  DESKTOP_CLIENT_KINDS,
  claudeCodeStdioCommand,
  desktopSnippet,
  maskedToken,
  type DesktopClientKind
} from './desktop-config'
import { TokenRow } from './TokenRow'

/**
 * "Connect a client" (mockup 17): Claude Desktop (stdio), Claude Code and generic JSON
 * (Streamable HTTP with the token). The snippet shows the token hidden; Copy puts the real
 * one in the clipboard.
 */
export function DesktopClientConfig({ status }: { status: McpDesktopStatus }): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const [kind, setKind] = useState<DesktopClientKind>('claudeDesktop')
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null)
  const client = t(`clients.${kind}`)
  const shown = desktopSnippet(
    kind,
    status.endpointUrl,
    maskedToken(status.tokenHint),
    status.stdio
  )

  const copy = (): void => {
    const withToken =
      kind === 'claudeDesktop'
        ? Promise.resolve(shown)
        : window.api.mcp
            .revealToken()
            .then((token) => desktopSnippet(kind, status.endpointUrl, token, status.stdio))
    withToken
      .then((text) => copyText(text))
      .then(
        () => setCopied('copied'),
        () => setCopied('failed')
      )
      .finally(() => window.setTimeout(() => setCopied(null), 1500))
  }

  return (
    <Section title={t('clients.title')}>
      <SegmentedControl
        size="sm"
        ariaLabel={t('clients.kind')}
        value={kind}
        onChange={setKind}
        options={DESKTOP_CLIENT_KINDS.map((value) => ({ value, label: t(`clients.${value}`) }))}
      />
      <CodeBlock label={t('clients.snippetLabel', { client })}>{shown}</CodeBlock>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button onClick={copy}>
          <CopyIcon className="size-3.5" />
          <span aria-live="polite">
            {copied === 'copied'
              ? t('copied')
              : copied === 'failed'
                ? t('copyFailed')
                : t('clients.copy')}
          </span>
        </Button>
        <p className="min-w-0 flex-1 text-ui-sm text-fg-muted">
          {kind === 'claudeDesktop'
            ? t('desktop.clients.stdioHint')
            : t('desktop.clients.httpHint')}
        </p>
      </div>
      {kind === 'claudeCode' && (
        <div className="flex flex-col gap-1">
          <p className="text-ui-sm text-fg-muted">{t('desktop.clients.claudeCodeStdio')}</p>
          <CodeBlock label={t('desktop.clients.claudeCodeStdioLabel')}>
            {claudeCodeStdioCommand(status.stdio)}
          </CodeBlock>
        </div>
      )}
      <TokenRow hint={status.tokenHint} persistent={status.tokenPersistent} />
    </Section>
  )
}
