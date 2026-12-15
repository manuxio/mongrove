import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import {
  claudeCodeOAuthCommand,
  clientSnippet,
  MCP_CLIENT_KINDS,
  type McpClientKind
} from './client-config'
import { CopyButton } from './CopyButton'
import { Section } from './Section'

/** "Connect a client": ready-to-copy configuration for Claude Code, Claude Desktop or JSON. */
export function ClientConfigSection({
  endpointUrl,
  token
}: {
  endpointUrl: string
  /** The value of a token just created, or null for the placeholder. */
  token: string | null
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const [kind, setKind] = useState<McpClientKind>('claudeCode')
  const snippet = clientSnippet(kind, endpointUrl, token)
  const client = t(`clients.${kind}`)
  const oauth = claudeCodeOAuthCommand(endpointUrl)

  return (
    <Section title={t('clients.title')} description={t('clients.description')}>
      <SegmentedControl
        ariaLabel={t('clients.kind')}
        value={kind}
        onChange={setKind}
        options={MCP_CLIENT_KINDS.map((value) => ({ value, label: t(`clients.${value}`) }))}
      />
      <CodeBlock label={t('clients.snippetLabel', { client })}>{snippet}</CodeBlock>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CopyButton text={snippet} label={t('clients.copy')} />
        <p className="min-w-0 flex-1 text-ui-sm text-fg-muted">
          {token ? t('clients.tokenFilled') : t('clients.tokenHint')}
        </p>
      </div>
      {kind === 'claudeCode' && (
        <div className="flex flex-col gap-2">
          <p className="text-fg-muted">{t('clients.oauthCode')}</p>
          <CodeBlock label={t('clients.oauthLabel')}>{oauth}</CodeBlock>
          <div>
            <CopyButton text={oauth} label={t('clients.copyCommand')} size="sm" />
          </div>
        </div>
      )}
      {kind === 'claudeDesktop' && <p className="text-fg-muted">{t('clients.oauthDesktop')}</p>}
      {kind === 'json' && <p className="text-fg-muted">{t('clients.oauthJson')}</p>}
    </Section>
  )
}
