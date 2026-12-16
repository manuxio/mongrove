import { useId, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { formatPipelineJson, formatPipelineShell } from '@shared/aggregation/pipeline'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import type { SavedConnection } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { Input } from '@renderer/components/ui/Input'
import { Kbd } from '@renderer/components/ui/Kbd'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { Select, type SelectOption } from '@renderer/components/ui/Select'
import { SplitButton } from '@renderer/components/ui/SplitButton'
import { ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { copyText } from '@renderer/lib/clipboard'
import { useHistoryStore } from '../history/history-store'
import { HistoryIcon, LoadIcon, SaveIcon } from '../history/icons'
import { CopyIcon, PlayIcon, StopIcon } from '../results/icons'
import { AggregationOptionsPopover } from './AggregationOptionsPopover'
import { LoadPipelineDialog } from './LoadPipelineDialog'
import { OpenPipelineInMenu } from './OpenPipelineInMenu'
import { PastePipelineDialog } from './PastePipelineDialog'
import { SavePipelineDialog } from './SavePipelineDialog'
import { enabledStages, optionsFrom, replaceStages, stagesFromSaved } from './state'
import type { AggregationController } from './use-aggregation-controller'

const DEFAULT_READ_PREFERENCE = 'default'
type ReadPreferenceChoice = ReadPreferenceMode | typeof DEFAULT_READ_PREFERENCE

interface AggregationToolbarProps {
  controller: AggregationController
  connection: SavedConnection | undefined
  running: boolean
  /** Run pipeline (asks first for $out / $merge). */
  onRun: () => void
}

/**
 * Run pipeline (+ Run count), Stop, Load / Save pipeline, Query history, Copy / Paste, Open
 * in… (SmartShell), Options, read preference and timeout (PROJECT.md §5, mockup 03).
 */
export function AggregationToolbar({
  controller,
  connection,
  running,
  onRun
}: AggregationToolbarProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { t: tq } = useTranslation('query')
  const { t: th } = useTranslation('history')
  const timeoutId = useId()
  const { state, update, validation, target } = controller
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const historyOpen = useHistoryStore((s) => s.panelOpen && s.pinned === null)

  const connectionReadPreference = connection?.config.readPreference ?? 'primary'
  const connectionTimeoutMs = connection?.config.maxTimeMS
  // Read preference modes are MongoDB names: not translated.
  const readPreferenceOptions: SelectOption<ReadPreferenceChoice>[] = [
    {
      value: DEFAULT_READ_PREFERENCE,
      label: tq('toolbar.readPreferenceDefault', { mode: connectionReadPreference })
    },
    ...READ_PREFERENCE_MODES.map((mode) => ({ value: mode, label: mode }))
  ]
  const timeoutHint = connectionTimeoutMs
    ? tq('toolbar.timeoutDefault', { ms: connectionTimeoutMs })
    : tq('toolbar.timeoutNone')

  const enabled = enabledStages(state.stages)
  const copy = (format: 'shell' | 'json'): void => {
    const text = format === 'shell' ? formatPipelineShell(enabled) : formatPipelineJson(enabled)
    if (text === null) {
      setCopied('failed')
      window.setTimeout(() => setCopied(null), 2000)
      return
    }
    void copyText(text)
      .then(() => setCopied('ok'))
      .catch(() => setCopied('failed'))
      .finally(() => window.setTimeout(() => setCopied(null), 2000))
  }

  return (
    <div
      role="toolbar"
      aria-label={t('toolbar.label')}
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <ToolbarGroup>
        <SplitButton
          onClick={onRun}
          disabled={!validation.valid}
          title={validation.valid ? t('toolbar.runTooltip') : t('toolbar.runInvalid')}
          menuLabel={t('toolbar.runMenu')}
          menu={
            <DropdownMenu.Item
              disabled={!validation.valid || controller.writes}
              onSelect={controller.countCurrent}
              className={MENU_ITEM}
            >
              {t('toolbar.runCount')}
            </DropdownMenu.Item>
          }
        >
          <PlayIcon className="size-3.5" />
          {t('toolbar.run')}
          <Kbd tone="inherit">{tq('toolbar.runShortcut')}</Kbd>
        </SplitButton>
        {running && (
          <Button
            variant="danger-outline"
            onClick={controller.stop}
            title={tq('toolbar.stopTooltip')}
          >
            <StopIcon className="size-3.5" />
            {tq('toolbar.stop')}
          </Button>
        )}
      </ToolbarGroup>
      <ToolbarGroup>
        <Button variant="ghost" onClick={() => setLoading(true)} title={t('toolbar.loadTooltip')}>
          <LoadIcon className="size-3.5" />
          {t('toolbar.load')}
        </Button>
        <Button
          variant="ghost"
          disabled={state.stages.length === 0}
          onClick={() => setSaving(true)}
          title={t('toolbar.saveTooltip')}
        >
          <SaveIcon className="size-3.5" />
          {t('toolbar.save')}
        </Button>
        <Button
          variant="ghost"
          aria-pressed={historyOpen}
          onClick={() => {
            const store = useHistoryStore.getState()
            if (historyOpen) store.closePanel()
            else store.openPanel({ scope: 'collection' })
          }}
          title={th('toolbar.historyTooltip')}
        >
          <HistoryIcon className="size-3.5" />
          {th('toolbar.history')}
        </Button>
      </ToolbarGroup>
      <ToolbarGroup>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              variant="ghost"
              disabled={enabled.length === 0}
              title={t('toolbar.copyTooltip')}
            >
              <CopyIcon className="size-3.5" />
              <span aria-live="polite">
                {copied === 'ok'
                  ? t('toolbar.copied')
                  : copied === 'failed'
                    ? t('toolbar.copyFailed')
                    : t('toolbar.copy')}
              </span>
              <ChevronDownIcon className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={() => copy('shell')}>
                {t('toolbar.copyShell')}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={() => copy('json')}>
                {t('toolbar.copyJson')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <Button variant="ghost" onClick={() => setPasting(true)} title={t('toolbar.pasteTooltip')}>
          {t('toolbar.paste')}
        </Button>
        <OpenPipelineInMenu controller={controller} />
      </ToolbarGroup>

      <ToolbarSpacer />
      <ToolbarGroup>
        <AggregationOptionsPopover controller={controller} />
      </ToolbarGroup>
      <ToolbarGroup className="gap-2">
        <span className="text-fg-muted" aria-hidden="true">
          {tq('toolbar.readPreference')}
        </span>
        <Select<ReadPreferenceChoice>
          ariaLabel={tq('toolbar.readPreference')}
          value={state.readPreference ?? DEFAULT_READ_PREFERENCE}
          onChange={(choice) =>
            update((s) => ({
              ...s,
              readPreference: choice === DEFAULT_READ_PREFERENCE ? null : choice
            }))
          }
          options={readPreferenceOptions}
          className="w-52"
        />
      </ToolbarGroup>
      <ToolbarGroup className="gap-2">
        <label htmlFor={timeoutId} className="text-fg-muted">
          {tq('toolbar.timeout')}
        </label>
        <Input
          id={timeoutId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={state.timeoutMs}
          placeholder={tq('toolbar.timeoutPlaceholder')}
          title={validation.timeoutValid ? timeoutHint : tq('toolbar.timeoutInvalid')}
          invalid={!validation.timeoutValid}
          onChange={(event) => {
            const timeoutMs = event.target.value
            update((s) => ({ ...s, timeoutMs }))
          }}
          mono
          className="w-28"
        />
      </ToolbarGroup>

      <LoadPipelineDialog
        open={loading}
        onOpenChange={setLoading}
        database={target.database}
        collection={target.collection}
        onLoad={(saved) =>
          update((s) => ({
            ...replaceStages(s, stagesFromSaved(saved.stages)),
            options: optionsFrom(saved.options)
          }))
        }
      />
      <SavePipelineDialog
        open={saving}
        onOpenChange={setSaving}
        database={target.database}
        collection={target.collection}
        stages={state.stages}
        options={state.options}
      />
      <PastePipelineDialog
        open={pasting}
        onOpenChange={setPasting}
        onPaste={(stages, mode) =>
          update((s) =>
            mode === 'replace'
              ? replaceStages(s, stages)
              : { ...s, stages: [...s.stages, ...stages], selectedStageId: stages[0]?.id ?? null }
          )
        }
      />
    </div>
  )
}
