import { useTranslation } from 'react-i18next'
import {
  EXPORT_FORMATS,
  compressionsFor,
  type Compression,
  type CsvDateFormat,
  type CsvDelimiter,
  type EjsonMode,
  type ExportFormat,
  type ExportOptions
} from '@shared/types/import-export'
import { cx } from '@renderer/components/ui/cx'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { CsvFieldList } from './CsvFieldList'
import { ExportPreview } from './ExportPreview'
import {
  hasColumns,
  singleCollection,
  withFormat,
  type ExportDraft,
  type ExportInit
} from './export-model'

/** Delimiter options of the CSV selects (export and import), labels by key. */
export const DELIMITER_KEYS: Record<CsvDelimiter, string> = {
  ',': 'delimiters.comma',
  ';': 'delimiters.semicolon',
  '\t': 'delimiters.tab',
  '|': 'delimiters.pipe'
}

/** Step 2: format cards, their options, the CSV fields and a preview. */
export function ExportFormatStep({
  init,
  draft,
  onChange
}: {
  init: ExportInit
  draft: ExportDraft
  onChange: (draft: ExportDraft) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const setOptions = (patch: Partial<ExportOptions>): void =>
    onChange({
      ...draft,
      options: { ...draft.options, ...patch },
      // The suggested file name changes with the compression: choose the file again.
      path: 'compression' in patch ? null : draft.path
    })
  const single = singleCollection(init, draft)
  const showFields = hasColumns(draft.format) && single !== null && draft.scope === 'all'

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t('format.label')} className="grid grid-cols-5 gap-2">
        {EXPORT_FORMATS.map((format) => (
          <FormatCard
            key={format}
            format={format}
            selected={draft.format === format}
            onSelect={() => onChange(withFormat(draft, format))}
          />
        ))}
      </div>
      <div className={cx('grid gap-4', showFields ? 'grid-cols-[16rem_1fr]' : 'grid-cols-1')}>
        {showFields && (
          <CsvFieldList
            connectionId={init.connectionId}
            namespace={single}
            fields={draft.options.fields}
            flatten={draft.options.flatten}
            onChange={(fields) => setOptions({ fields })}
          />
        )}
        <div className="flex min-w-0 flex-col gap-3">
          <h3 className="font-medium">{t('format.options')}</h3>
          <FormatOptions format={draft.format} options={draft.options} onChange={setOptions} />
          <ExportPreview init={init} draft={draft} />
        </div>
      </div>
      {hasColumns(draft.format) && !showFields && (
        <p className="text-fg-muted">{t('format.fieldsAuto')}</p>
      )}
    </div>
  )
}

function FormatCard({
  format,
  selected,
  onSelect
}: {
  format: ExportFormat
  selected: boolean
  onSelect: () => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        'flex flex-col items-start gap-1 rounded-panel border px-3 py-2.5 text-left',
        selected ? 'border-accent bg-accent-subtle' : 'border-border enabled:hover:bg-hover'
      )}
    >
      <span className="font-semibold">{t(`format.names.${format}`)}</span>
      <span className="text-ui-sm text-fg-muted">{t(`format.descriptions.${format}`)}</span>
    </button>
  )
}

function FormatOptions({
  format,
  options,
  onChange
}: {
  format: ExportFormat
  options: ExportOptions
  onChange: (patch: Partial<ExportOptions>) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
      {(format === 'json' || format === 'ndjson') && (
        <div className="col-span-2 flex flex-col gap-1">
          <span className="text-ui-sm text-fg-muted">{t('format.ejsonMode')}</span>
          <SegmentedControl<EjsonMode>
            ariaLabel={t('format.ejsonMode')}
            value={options.ejson}
            onChange={(ejson) => onChange({ ejson })}
            options={[
              { value: 'relaxed', label: t('format.relaxed') },
              { value: 'canonical', label: t('format.canonical') }
            ]}
          />
          <span className="text-ui-sm text-fg-muted">
            {options.ejson === 'relaxed' ? t('format.relaxedHint') : t('format.canonicalHint')}
          </span>
        </div>
      )}
      {format === 'json' && (
        <Switch
          checked={options.pretty}
          onCheckedChange={(pretty) => onChange({ pretty })}
          label={t('format.pretty')}
        />
      )}
      {format === 'csv' && (
        <>
          <Select<CsvDelimiter>
            label={t('format.delimiter')}
            value={options.delimiter}
            onChange={(delimiter) => onChange({ delimiter })}
            options={(Object.keys(DELIMITER_KEYS) as CsvDelimiter[]).map((value) => ({
              value,
              label: t(DELIMITER_KEYS[value])
            }))}
          />
          <Select<CsvDateFormat>
            label={t('format.dates')}
            value={options.dates}
            onChange={(dates) => onChange({ dates })}
            options={[
              { value: 'iso', label: t('format.datesIso') },
              { value: 'epochMillis', label: t('format.datesEpoch') }
            ]}
          />
          <Switch
            checked={options.header}
            onCheckedChange={(header) => onChange({ header })}
            label={t('format.header')}
          />
          <Switch
            checked={options.flatten}
            onCheckedChange={(flatten) => onChange({ flatten, fields: [] })}
            label={t('format.flatten')}
          />
        </>
      )}
      {format === 'xlsx' && (
        <>
          <Switch
            checked={options.flatten}
            onCheckedChange={(flatten) => onChange({ flatten, fields: [] })}
            label={t('format.flatten')}
          />
          <p className="col-span-2 text-ui-sm text-fg-muted">{t('format.xlsxHint')}</p>
        </>
      )}
      {format === 'bson' && (
        <Switch
          checked={options.metadata}
          onCheckedChange={(metadata) => onChange({ metadata })}
          label={t('format.metadata')}
          description={t('format.metadataHint')}
        />
      )}
      <div className="col-span-2 flex flex-col gap-1">
        <span className="text-ui-sm text-fg-muted">{t('format.compression')}</span>
        <SegmentedControl<Compression>
          ariaLabel={t('format.compression')}
          value={options.compression}
          onChange={(compression) => onChange({ compression })}
          options={compressionsFor(format).map((value) => ({
            value,
            label: t(`format.compressions.${value}`)
          }))}
        />
        {format === 'xlsx' && (
          <span className="text-ui-sm text-fg-muted">{t('format.xlsxNoGzip')}</span>
        )}
      </div>
    </div>
  )
}
