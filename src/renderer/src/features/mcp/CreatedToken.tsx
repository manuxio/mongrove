import { useTranslation } from 'react-i18next'
import type { CreateMcpTokenResponse } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { CopyButton } from './CopyButton'

/** The value of a token just created: shown once, with a copy button. */
export function CreatedToken({
  created,
  onDone
}: {
  created: CreateMcpTokenResponse
  onDone: () => void
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-panel border border-success/40 bg-success/10 p-4"
    >
      <p className="font-medium text-fg">
        {t('tokens.createdTitle', { name: created.token.name })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded-control border border-border bg-surface px-3 py-1.5 font-mono break-all text-fg select-all">
          {created.value}
        </code>
        <CopyButton text={created.value} label={t('tokens.copyValue')} variant="primary" />
      </div>
      <InlineStatus tone="warning">{t('tokens.shownOnce')}</InlineStatus>
      <div>
        <Button variant="subtle" size="sm" onClick={onDone}>
          {t('tokens.done')}
        </Button>
      </div>
    </div>
  )
}
