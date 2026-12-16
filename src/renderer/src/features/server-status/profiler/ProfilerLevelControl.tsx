import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProfilerStatus, ProfilingLevel } from '@shared/types/server-status'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { levelChanged, parseSlowms, type LevelForm } from './profiler-model'

const LEVELS: readonly ProfilingLevel[] = [0, 1, 2]

/**
 * Profiling level (off / slow operations / all operations) and slowms of a database, with
 * *Apply* after confirmation (typed database name on protected connections).
 */
export function ProfilerLevelControl({
  connectionId,
  database,
  status,
  locked,
  lockedReason,
  typedConfirmation,
  onChanged
}: {
  connectionId: string
  database: string
  status: ProfilerStatus
  locked: boolean
  lockedReason: string
  typedConfirmation: boolean
  onChanged: (status: ProfilerStatus) => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const [form, setForm] = useState<LevelForm>({
    level: status.level,
    slowms: String(status.slowms)
  })
  const [confirming, setConfirming] = useState(false)

  const slowms = parseSlowms(form.slowms)
  const changed = levelChanged(form, status)
  const levelOptions = LEVELS.map((level) => ({
    value: String(level),
    label: t(`profiler.level.${level}`)
  }))

  return (
    <section
      aria-label={t('profiler.levelTitle')}
      className="flex flex-col gap-3 rounded-panel border border-border bg-surface p-4"
    >
      <h3 className="font-semibold text-fg">{t('profiler.levelTitle')}</h3>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1">
          <span id={`${connectionId}-${database}-level`} className="text-ui-sm text-fg-muted">
            {t('profiler.levelLabel')}
          </span>
          <SegmentedControl
            labelledBy={`${connectionId}-${database}-level`}
            value={String(form.level)}
            onChange={(value) => setForm((f) => ({ ...f, level: Number(value) as ProfilingLevel }))}
            options={levelOptions}
            disabled={locked}
          />
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-ui-sm text-fg-muted">{t('profiler.slowms')}</span>
          <Input
            value={form.slowms}
            onChange={(event) => setForm((f) => ({ ...f, slowms: event.target.value }))}
            inputMode="numeric"
            invalid={slowms === null}
            disabled={locked}
            className="w-32"
            mono
          />
        </label>
        <span className="inline-flex" title={locked ? lockedReason : undefined}>
          <Button
            variant="primary"
            onClick={() => setConfirming(true)}
            disabled={locked || !changed || slowms === null || (status.mongos && form.level !== 0)}
          >
            {t('profiler.apply')}
          </Button>
        </span>
      </div>
      <p className="text-ui-sm text-fg-muted">{t(`profiler.levelHint.${form.level}`)}</p>
      {slowms === null && <InlineStatus tone="danger">{t('profiler.slowmsInvalid')}</InlineStatus>}
      {status.mongos && <InlineStatus tone="warning">{t('profiler.mongos')}</InlineStatus>}
      {status.hasFilter && <InlineStatus tone="neutral">{t('profiler.hasFilter')}</InlineStatus>}
      {form.level === 2 && (
        <InlineStatus tone="warning">{t('profiler.level2Warning')}</InlineStatus>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('profiler.confirmTitle')}
        message={t('profiler.confirmMessage', {
          database,
          level: t(`profiler.level.${form.level}`),
          slowms: slowms ?? 0
        })}
        confirmLabel={t('profiler.apply')}
        {...(typedConfirmation ? { typedConfirmation: database } : {})}
        onConfirm={async () => {
          if (slowms === null) return
          const next = await window.api.profiler.setLevel({
            connectionId,
            database,
            level: form.level,
            slowms,
            ...(typedConfirmation ? { confirmName: database } : {})
          })
          onChanged(next)
        }}
      />
    </section>
  )
}
