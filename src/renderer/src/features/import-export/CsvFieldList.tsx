import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SCHEMA_SAMPLE_MAX_SIZE } from '@shared/types/schema-sample'
import type { Namespace } from '@shared/types/import-export'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useAdminErrorText } from '../database-admin/errors'
import { Checkbox } from '../mcp/Checkbox'
import { csvFieldsFromSample } from './csv-fields'
import { toggleIn } from './export-model'
import { useKeyedLoad } from './use-keyed-load'

/** CSV columns: sampled field paths with checkboxes and "Scan more docs" (mockup 09). */
export function CsvFieldList({
  connectionId,
  namespace,
  fields,
  flatten,
  onChange
}: {
  connectionId: string
  namespace: Namespace
  fields: string[]
  flatten: boolean
  onChange: (fields: string[]) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const errorText = useAdminErrorText()
  const [sampleSize, setSampleSize] = useState<number | undefined>(undefined)
  const { database, collection } = namespace
  const sample = useKeyedLoad(
    JSON.stringify([connectionId, database, collection, sampleSize]),
    () =>
      window.api.schema.sample({
        connectionId,
        database,
        collection,
        ...(sampleSize ? { sampleSize } : {})
      })
  )
  const loaded = sample.state === 'error' ? { ...sample, error: errorText(sample.error) } : sample

  const sampled = sample.state === 'ready' ? sample.value : null
  const options = useMemo(
    () => (sampled ? csvFieldsFromSample(sampled.fields, flatten) : []),
    [sampled, flatten]
  )
  const all = useMemo(() => options.map((option) => option.path), [options])

  // Every field starts checked; fields that are no longer offered are dropped.
  useEffect(() => {
    if (all.length === 0) return
    const kept = fields.filter((field) => all.includes(field))
    if (fields.length === 0) onChange(all)
    else if (kept.length !== fields.length) onChange(kept)
  }, [all, fields, onChange])

  return (
    <section aria-label={t('fields.label')} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">
          {t('fields.count', { checked: fields.length, total: all.length })}
        </h3>
        <Button
          variant="link"
          size="sm"
          disabled={loaded.state === 'loading' || sampleSize === SCHEMA_SAMPLE_MAX_SIZE}
          onClick={() => setSampleSize(SCHEMA_SAMPLE_MAX_SIZE)}
        >
          {t('fields.scanMore')}
        </Button>
      </div>
      <div className="max-h-64 min-h-24 overflow-auto rounded-panel border border-border px-3 py-1">
        {loaded.state === 'loading' && (
          <InlineStatus tone="busy">{t('fields.loading')}</InlineStatus>
        )}
        {loaded.state === 'error' && (
          <InlineStatus tone="danger" role="alert">
            {loaded.error}
          </InlineStatus>
        )}
        {loaded.state === 'ready' && options.length === 0 && (
          <p className="py-1 text-fg-muted">{t('fields.none')}</p>
        )}
        {options.map((option) => (
          <div key={option.path} className="flex items-center gap-2">
            <Checkbox
              checked={fields.includes(option.path)}
              onChange={() => onChange(toggleIn(fields, option.path, all))}
              label={option.path}
              mono
              className="min-w-0 flex-1"
            />
            {(option.type === 'array' || option.type === 'object') && (
              <span className="text-ui-sm text-fg-muted">{option.type}</span>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
