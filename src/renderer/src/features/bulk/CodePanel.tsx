import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { ChevronDownIcon, ChevronRightIcon } from '@renderer/components/ui/icons'
import { copyText } from '@renderer/lib/clipboard'
import { useCanUseShell } from '../access/hooks'
import { CopyIcon } from '../results/icons'
import { ShellIcon } from '../shell/icons'

/**
 * The query that will run (filter + update, or filter for a delete) as mongosh code, live
 * (features/bulk-changes.md, "Query panel"): open by default; Copy and Open in SmartShell.
 */
export function CodePanel({
  code,
  kind,
  onOpenInShell
}: {
  /** Null while the change is not valid. */
  code: string | null
  kind: 'operators' | 'pipeline' | null
  onOpenInShell: (code: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const shell = useCanUseShell()
  const [open, setOpen] = useState(true)
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-2 rounded-panel border border-border bg-surface-muted/50">
      <div className="flex min-h-control flex-wrap items-center gap-2 px-2 py-1">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
          {t('code.title')}
        </Button>
        {kind && (
          <Badge tone="accent">
            {kind === 'pipeline' ? t('changes.kindPipeline') : t('changes.kindOperators')}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={code === null}
            onClick={() => {
              if (code === null) return
              copyText(code)
                .then(() => {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1500)
                })
                .catch(() => undefined)
            }}
          >
            <CopyIcon className="size-3.5" />
            {copied ? t('code.copied') : t('code.copy')}
          </Button>
          {shell && (
            <Button
              variant="ghost"
              size="sm"
              disabled={code === null}
              onClick={() => code !== null && onOpenInShell(code)}
            >
              <ShellIcon className="size-3.5" />
              {t('code.openShell')}
            </Button>
          )}
        </div>
      </div>
      {open && (
        <div className="px-2 pb-2">
          {code === null ? (
            <p className="px-1 text-ui-sm text-fg-muted">{t('code.invalid')}</p>
          ) : (
            <CodeBlock label={t('code.label')} language="shell">
              {code}
            </CodeBlock>
          )}
        </div>
      )}
    </div>
  )
}
