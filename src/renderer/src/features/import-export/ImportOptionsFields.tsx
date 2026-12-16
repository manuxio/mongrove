import { useTranslation } from 'react-i18next'
import type { CsvDelimiter, CsvTypeMode, ImportMode } from '@shared/types/import-export'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { Checkbox } from '../mcp/Checkbox'
import { DELIMITER_KEYS } from './ExportFormatStep'
import type { ImportDraft } from './import-model'

type Props = { draft: ImportDraft; onChange: (draft: ImportDraft) => void }

/** CSV parsing options: delimiter, header row, types, empty cells. */
export function CsvImportOptions({ draft, onChange }: Props): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const options = draft.options
  const set = (patch: Partial<ImportDraft['options']>): void =>
    onChange({ ...draft, options: { ...options, ...patch } })
  return (
    <fieldset className="grid grid-cols-2 gap-x-4 gap-y-3">
      <legend className="mb-2 font-medium">{t('import.csvOptions')}</legend>
      <Select<CsvDelimiter | 'auto'>
        label={t('format.delimiter')}
        value={options.delimiter}
        onChange={(delimiter) => set({ delimiter })}
        options={[
          { value: 'auto', label: t('delimiters.auto') },
          ...(Object.keys(DELIMITER_KEYS) as CsvDelimiter[]).map((value) => ({
            value,
            label: t(DELIMITER_KEYS[value])
          }))
        ]}
      />
      <Select<CsvTypeMode>
        label={t('import.types')}
        value={options.types}
        onChange={(types) => set({ types })}
        options={[
          { value: 'infer', label: t('import.typesInfer') },
          { value: 'string', label: t('import.typesString') }
        ]}
      />
      <Switch
        checked={options.header}
        onCheckedChange={(header) => set({ header })}
        label={t('import.header')}
      />
      <Switch
        checked={options.ignoreEmpty}
        onCheckedChange={(ignoreEmpty) => set({ ignoreEmpty })}
        label={t('import.ignoreEmpty')}
      />
      {options.types === 'infer' && (
        <p className="col-span-2 text-ui-sm text-fg-muted">{t('import.typesInferHint')}</p>
      )}
    </fieldset>
  )
}

/** Insert / upsert (keys) / drop then insert, with the drop confirmation; on error. */
export function ImportModeFields({
  draft,
  onChange,
  typedConfirmation
}: Props & { typedConfirmation: boolean }): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const options = draft.options
  const setMode = (mode: ImportMode): void =>
    onChange({ ...draft, options: { ...options, mode }, dropConfirmed: false, confirmName: '' })
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 font-medium">{t('import.mode')}</legend>
      <SegmentedControl<ImportMode>
        ariaLabel={t('import.mode')}
        value={options.mode}
        onChange={setMode}
        options={[
          { value: 'insert', label: t('import.modes.insert') },
          { value: 'upsert', label: t('import.modes.upsert') },
          { value: 'dropInsert', label: t('import.modes.dropInsert') }
        ]}
      />
      <p className="text-ui-sm text-fg-muted">{t(`import.modeHints.${options.mode}`)}</p>
      {options.mode === 'upsert' && (
        <TextField
          label={t('import.keys')}
          hint={t('import.keysHint')}
          value={draft.keysText}
          onChange={(e) => onChange({ ...draft, keysText: e.target.value })}
          mono
          spellCheck={false}
          autoComplete="off"
        />
      )}
      {options.mode === 'dropInsert' && (
        <div className="flex flex-col gap-2 rounded-panel border border-danger/40 p-3">
          <InlineStatus tone="danger">
            {t('import.dropWarning', { namespace: `${draft.database}.${draft.collection}` })}
          </InlineStatus>
          <Checkbox
            checked={draft.dropConfirmed}
            onChange={(dropConfirmed) => onChange({ ...draft, dropConfirmed })}
            label={t('import.dropConfirm')}
          />
          {typedConfirmation && (
            <TextField
              label={t('import.typeToConfirm', { name: draft.collection })}
              value={draft.confirmName}
              onChange={(e) => onChange({ ...draft, confirmName: e.target.value })}
              autoComplete="off"
              spellCheck={false}
              mono
            />
          )}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className="text-ui-sm text-fg-muted">{t('import.onError')}</span>
        <SegmentedControl<'continue' | 'stop'>
          ariaLabel={t('import.onError')}
          value={options.stopOnError ? 'stop' : 'continue'}
          onChange={(value) =>
            onChange({ ...draft, options: { ...options, stopOnError: value === 'stop' } })
          }
          options={[
            { value: 'continue', label: t('import.continue') },
            { value: 'stop', label: t('import.stop') }
          ]}
        />
      </div>
    </fieldset>
  )
}
