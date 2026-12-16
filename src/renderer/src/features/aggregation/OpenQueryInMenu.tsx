import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { ToolbarGroup } from '@renderer/components/ui/Toolbar'
import { useCanUseShell } from '../access/hooks'
import { parseCountField, type QueryFields } from '../query/state'
import { openQueryInShell } from '../shell/open'
import { openQueryInAggregation } from './open'

/**
 * "Open query in…" of the query tab toolbar (PROJECT.md §4): the typed query in a new
 * aggregation editor (filter → $match, sort → $sort, skip → $skip, limit → $limit,
 * projection → $project), or as mongosh code in a new SmartShell tab (hidden where the
 * user may not use the SmartShell).
 */
export function OpenQueryInMenu({
  target,
  fields
}: {
  target: CollectionRef
  fields: QueryFields
}): React.JSX.Element {
  const { t } = useTranslation(['aggregation', 'shell'])
  const shell = useCanUseShell()
  const openInShell = (): void => {
    openQueryInShell(target, {
      filter: fields.filter,
      projection: fields.projection,
      sort: fields.sort,
      skip: parseCountField(fields.skip) ?? 0,
      limit: parseCountField(fields.limit) ?? 0
    })
  }
  return (
    <ToolbarGroup>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="ghost" title={t('openIn.tooltip')}>
            {t('openIn.label')}
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
            <DropdownMenu.Item
              className={MENU_ITEM}
              onSelect={() => openQueryInAggregation(target, fields)}
            >
              {t('openIn.aggregation')}
            </DropdownMenu.Item>
            {shell && (
              <DropdownMenu.Item className={MENU_ITEM} onSelect={openInShell}>
                {t('shell:openIn.shell')}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </ToolbarGroup>
  )
}
