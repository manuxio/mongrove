import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { parseAggregationOptions } from '@shared/aggregation/options'
import { Button } from '@renderer/components/ui/Button'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { useCanUseShell } from '../access/hooks'
import { openPipelineInShell } from '../shell/open'
import { enabledStages } from './state'
import type { AggregationController } from './use-aggregation-controller'

/**
 * "Open in…" of the aggregation toolbar: the pipeline (enabled stages and options) as
 * mongosh code in a new SmartShell tab. Hidden where the user may not use the SmartShell.
 */
export function OpenPipelineInMenu({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element | null {
  const { t } = useTranslation('shell')
  const allowed = useCanUseShell()
  if (!allowed) return null
  const { stages, options } = controller.state
  const enabled = enabledStages(stages)
  const open = (): void => {
    // Options that do not parse are left out (the Options button shows the error).
    const parsed = parseAggregationOptions(options)
    openPipelineInShell(controller.target, enabled, parsed.ok ? parsed.value : undefined)
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" disabled={enabled.length === 0} title={t('openIn.pipelineTooltip')}>
          {t('openIn.label')}
          <ChevronDownIcon className="size-3.5" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
          <DropdownMenu.Item className={MENU_ITEM} onSelect={open}>
            {t('openIn.shell')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
