import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ChevronDownIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { RefreshIcon } from '../results/icons'
import { SettingsPanelIcon, TableIcon } from './chart-icons'

export type ExportKind = 'png' | 'svg' | 'csv'

interface ChartToolbarProps {
  settingsOpen: boolean
  onToggleSettings: () => void
  canRefresh: boolean
  onRefresh: () => void
  /** The tab's Auto-refresh control (features/auto-refresh.md), next to Refresh. */
  autoRefresh?: React.ReactNode
  /** Plotted / skipped counts; null before the first read. */
  counts: { plotted: number; skipped: number; sampled: boolean } | null
  /** A refresh runs with the chart on screen. */
  refreshing: boolean
  onStop: () => void
  zoomed: boolean
  onResetZoom: () => void
  showTable: boolean
  onToggleTable: () => void
  canExport: boolean
  canExportImage: boolean
  onExport: (kind: ExportKind) => void
}

/** The bar above the chart: settings, Refresh, documents plotted, zoom, Table, Export. */
export function ChartToolbar(props: ChartToolbarProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const { counts } = props
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border px-2 py-1">
      <IconButton
        size="sm"
        label={props.settingsOpen ? t('bar.hideSettings') : t('bar.showSettings')}
        aria-pressed={props.settingsOpen}
        onClick={props.onToggleSettings}
      >
        <SettingsPanelIcon />
      </IconButton>
      <Button variant="ghost" size="sm" disabled={!props.canRefresh} onClick={props.onRefresh}>
        <RefreshIcon className="size-3.5" />
        {t('bar.refresh')}
      </Button>
      {props.autoRefresh}
      {counts && (
        <span className="text-ui-sm text-fg-muted" role="status">
          {t('bar.plotted', { count: counts.plotted })}
          {counts.skipped > 0 && ` · ${t('bar.skipped', { count: counts.skipped })}`}
          {counts.sampled && ` · ${t('bar.sampled')}`}
        </span>
      )}
      {props.refreshing && (
        <span className="flex items-center gap-1.5 text-ui-sm text-fg-muted">
          <SpinnerIcon className="size-3.5" />
          {t('bar.reading')}
          <Button variant="link" size="sm" onClick={props.onStop}>
            {t('bar.stop')}
          </Button>
        </span>
      )}
      <span className="ml-auto flex items-center gap-1">
        {props.zoomed && (
          <Button variant="ghost" size="sm" onClick={props.onResetZoom}>
            {t('bar.resetZoom')}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={props.showTable}
          className={props.showTable ? 'bg-hover' : undefined}
          disabled={!props.canExport}
          onClick={props.onToggleTable}
        >
          <TableIcon className="size-3.5" />
          {t('bar.table')}
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="ghost" size="sm" disabled={!props.canExport}>
              {t('bar.export')}
              <ChevronDownIcon className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={MENU_CONTENT}>
              <DropdownMenu.Item
                className={MENU_ITEM}
                disabled={!props.canExportImage}
                onSelect={() => props.onExport('png')}
              >
                {t('bar.exportPng')}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={MENU_ITEM}
                disabled={!props.canExportImage}
                onSelect={() => props.onExport('svg')}
              >
                {t('bar.exportSvg')}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={() => props.onExport('csv')}>
                {t('bar.exportCsv')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </span>
    </div>
  )
}
