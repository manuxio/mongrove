import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { SCHEMA_ANALYSIS_MAX_SIZE, SCHEMA_ANALYSIS_MIN_SIZE } from '@shared/types/schema-analysis'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { PlayIcon, StopIcon } from '../../results/icons'

interface SchemaToolbarProps {
  sampleSize: string
  sampleSizeValid: boolean
  filter: string
  /** Null when valid, else the translated problem. */
  filterError: string | null
  running: boolean
  hasResult: boolean
  onSampleSizeChange: (value: string) => void
  onFilterChange: (value: string) => void
  onAnalyze: () => void
  onStop: () => void
  onExport: () => void
}

/** Sample size, optional filter, Analyze / Stop and Export JSON. */
export function SchemaToolbar({
  sampleSize,
  sampleSizeValid,
  filter,
  filterError,
  running,
  hasResult,
  onSampleSizeChange,
  onFilterChange,
  onAnalyze,
  onStop,
  onExport
}: SchemaToolbarProps): React.JSX.Element {
  const { t } = useTranslation('insights')
  const sizeId = useId()
  const filterId = useId()
  const limits = { min: SCHEMA_ANALYSIS_MIN_SIZE, max: SCHEMA_ANALYSIS_MAX_SIZE }
  const canRun = sampleSizeValid && filterError === null && !running

  const onEnter = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && canRun) {
      event.preventDefault()
      onAnalyze()
    }
  }

  return (
    <Toolbar label={t('schema.toolbarLabel')} className="px-0">
      <ToolbarGroup className="gap-2">
        <label htmlFor={sizeId} className="text-fg-muted">
          {t('schema.sampleSize')}
        </label>
        <Input
          id={sizeId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={sampleSize}
          onChange={(event) => onSampleSizeChange(event.target.value)}
          onKeyDown={onEnter}
          invalid={!sampleSizeValid}
          title={
            sampleSizeValid
              ? t('schema.sampleSizeHint', limits)
              : t('schema.sampleSizeInvalid', limits)
          }
          mono
          className="w-24"
        />
      </ToolbarGroup>
      <ToolbarGroup className="min-w-[14rem] flex-1 gap-2">
        <label htmlFor={filterId} className="text-fg-muted">
          {t('schema.filter')}
        </label>
        <Input
          id={filterId}
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={filter}
          onChange={(event) => onFilterChange(event.target.value)}
          onKeyDown={onEnter}
          placeholder={t('schema.filterPlaceholder')}
          invalid={filterError !== null}
          title={filterError ?? t('schema.filterHint')}
          mono
          className="min-w-0 flex-1"
        />
      </ToolbarGroup>
      <ToolbarGroup>
        {running ? (
          <Button variant="danger-outline" onClick={onStop}>
            <StopIcon className="size-3.5" />
            {t('schema.stop')}
          </Button>
        ) : (
          <Button variant="primary" onClick={onAnalyze} disabled={!canRun}>
            <PlayIcon className="size-3.5" />
            {hasResult ? t('schema.analyzeAgain') : t('schema.analyze')}
          </Button>
        )}
      </ToolbarGroup>
      <ToolbarSpacer />
      <ToolbarGroup>
        <Button
          variant="ghost"
          onClick={onExport}
          disabled={!hasResult}
          title={t('schema.exportTooltip')}
        >
          {t('schema.export')}
        </Button>
      </ToolbarGroup>
    </Toolbar>
  )
}
