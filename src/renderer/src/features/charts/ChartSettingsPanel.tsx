import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { MAX_CHART_DOCUMENTS } from '@shared/types/charts'
import { ChartTypePicker } from './ChartTypePicker'
import { FieldInput } from './FieldInput'
import type { FieldInfo } from './field-discovery'
import { TypeSettings } from './TypeSettings'
import type { ChartSettings, TimeZoneMode } from './settings'

interface ChartSettingsPanelProps {
  settings: ChartSettings
  onChange: (settings: ChartSettings) => void
  fields: readonly FieldInfo[]
  /** Documents read (field counts are out of it). */
  total: number
}

function Section({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-ui-sm font-semibold text-fg-muted">{title}</h3>
      {children}
    </section>
  )
}

/** "Max documents": typed freely, applied on Enter or when leaving the field (1–100,000). */
function MaxDocumentsInput({
  value,
  onChange
}: {
  value: number
  onChange: (value: number) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation('charts')
  // What is typed, until applied (null: the current value).
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? String(value)
  const parsed = /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN
  const valid = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_CHART_DOCUMENTS
  const commit = (): void => {
    if (valid && parsed !== value) onChange(parsed)
    setDraft(null)
  }
  return (
    <Field
      label={t('settings.maxDocuments')}
      hint={t('settings.maxDocumentsHint', {
        max: new Intl.NumberFormat(i18n.language).format(MAX_CHART_DOCUMENTS)
      })}
    >
      {(ids) => (
        <Input
          id={ids.id}
          aria-describedby={ids.describedBy}
          inputMode="numeric"
          value={text}
          invalid={!valid}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
          }}
        />
      )}
    </Field>
  )
}

/** The settings column of the Chart view: data, chart type, fields. */
export function ChartSettingsPanel({
  settings,
  onChange,
  fields,
  total
}: ChartSettingsPanelProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const sortDefault =
    settings.type === 'timeseries' ? t('settings.sortDefaultTime') : t('settings.sortDefault')
  const zoned =
    settings.type === 'heatmap' ||
    (settings.type === 'timeseries' && settings.timeseries.bucket !== 'none')
  return (
    <aside
      aria-label={t('settings.label')}
      className="flex w-64 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border p-3"
    >
      <Section title={t('settings.data')}>
        <MaxDocumentsInput
          value={settings.maxDocuments}
          onChange={(maxDocuments) => onChange({ ...settings, maxDocuments })}
        />
        <FieldInput
          label={t('settings.sort')}
          value={settings.sort?.field ?? ''}
          fields={fields}
          total={total}
          placeholder={sortDefault}
          onChange={(field) =>
            onChange({
              ...settings,
              sort: field === '' ? null : { field, direction: settings.sort?.direction ?? -1 }
            })
          }
        />
        {settings.sort && (
          <SegmentedControl
            ariaLabel={t('settings.direction')}
            size="sm"
            value={settings.sort.direction === 1 ? 'asc' : 'desc'}
            onChange={(direction) =>
              settings.sort &&
              onChange({
                ...settings,
                sort: { ...settings.sort, direction: direction === 'asc' ? 1 : -1 }
              })
            }
            options={[
              { value: 'desc', label: t('settings.descending') },
              { value: 'asc', label: t('settings.ascending') }
            ]}
          />
        )}
      </Section>
      <Section title={t('settings.chartType')}>
        <ChartTypePicker
          value={settings.type}
          onChange={(type) => onChange({ ...settings, type })}
        />
      </Section>
      <Section title={t('settings.fields')}>
        <TypeSettings settings={settings} onChange={onChange} fields={fields} total={total} />
        {zoned && (
          <Select
            label={t('settings.timeZone')}
            value={settings.timeZone}
            onChange={(timeZone: TimeZoneMode) => onChange({ ...settings, timeZone })}
            options={[
              { value: 'local', label: t('settings.timeZoneLocal') },
              { value: 'utc', label: t('settings.timeZoneUtc') }
            ]}
          />
        )}
      </Section>
    </aside>
  )
}
