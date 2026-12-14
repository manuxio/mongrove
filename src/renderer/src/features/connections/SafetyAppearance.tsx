import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AppearanceConfig,
  ConnectionConfig,
  Environment,
  SavedConnection
} from '@shared/types/connection'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { ColorPicker } from './ColorPicker'
import { useErrorText } from './error-text'
import { useConnectionsStore } from './store'
import { WarningBarPreview } from './WarningBarPreview'

const ENVIRONMENTS: readonly Environment[] = ['production', 'test', 'development', 'none']
const SAVE_DELAY_MS = 400

async function persistAppearance(
  config: ConnectionConfig,
  appearance: AppearanceConfig
): Promise<void> {
  const saved = await window.api.connections.save({
    config: { ...config, appearance },
    secrets: {}
  })
  useConnectionsStore.getState().upsertSaved(saved)
}

/**
 * "Safety and appearance" (§13), edited inline in the connection manager. Every change is
 * saved shortly after it is made (text fields are debounced); pending changes are flushed
 * when the section unmounts. Render with `key={connection id}`.
 */
export function SafetyAppearance({
  connection
}: {
  connection: SavedConnection
}): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const colorLabelId = useId()
  const [appearance, setAppearance] = useState<AppearanceConfig>(connection.config.appearance)
  const [error, setError] = useState<string | null>(null)

  // Config the next save applies the appearance to; pending (unsaved) appearance.
  const configRef = useRef<ConnectionConfig>(connection.config)
  const pendingRef = useRef<AppearanceConfig | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    configRef.current = connection.config
  }, [connection.config])

  // Debounced save: every change bumps `version` and restarts the timer.
  useEffect(() => {
    if (version === 0) return
    const handle = setTimeout(() => {
      const next = pendingRef.current
      pendingRef.current = null
      if (!next) return
      persistAppearance(configRef.current, next).then(
        () => setError(null),
        (err: unknown) => setError(errorText(err))
      )
    }, SAVE_DELAY_MS)
    return () => clearTimeout(handle)
  }, [version, errorText])

  // Flush a pending change when the section goes away (other connection selected, closed).
  useEffect(() => {
    const config = configRef
    const pending = pendingRef
    return () => {
      if (pending.current) void persistAppearance(config.current, pending.current).catch(() => {})
    }
  }, [])

  const update = (patch: Partial<AppearanceConfig>): void => {
    const next = { ...appearance, ...patch }
    pendingRef.current = next
    setAppearance(next)
    setVersion((v) => v + 1)
  }
  const updateBar = (patch: Partial<AppearanceConfig['warningBar']>): void =>
    update({ warningBar: { ...appearance.warningBar, ...patch } })

  return (
    <section
      aria-labelledby={`${colorLabelId}-title`}
      className="flex flex-col gap-4 rounded-lg border border-border p-4"
    >
      <h3 id={`${colorLabelId}-title`} className="font-semibold">
        {t('safety.title')}
      </h3>

      <div className="grid grid-cols-[minmax(8rem,auto)_1fr] items-center gap-x-4 gap-y-3">
        <span className="text-fg-muted">{t('safety.environment')}</span>
        <div>
          <SegmentedControl
            ariaLabel={t('safety.environment')}
            value={appearance.environment}
            onChange={(environment) => update({ environment })}
            options={ENVIRONMENTS.map((env) => ({
              value: env,
              label: t(`environment.long.${env}`)
            }))}
          />
        </div>
        <span id={colorLabelId} className="text-fg-muted">
          {t('safety.color')}
        </span>
        <ColorPicker
          labelId={colorLabelId}
          value={appearance.color}
          onChange={(color) => update({ color })}
        />
      </div>

      <Switch
        checked={appearance.tintWorkspace}
        onCheckedChange={(tintWorkspace) => update({ tintWorkspace })}
        label={t('safety.tint')}
        disabled={appearance.color === null}
        description={appearance.color === null ? t('safety.tintNeedsColor') : t('safety.tintHint')}
      />

      <div className="flex flex-col gap-3 rounded-md border border-border p-3">
        <Switch
          checked={appearance.warningBar.enabled}
          onCheckedChange={(enabled) => updateBar({ enabled })}
          label={t('safety.warningBar')}
        />
        {appearance.warningBar.enabled && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(8rem,1fr)_2fr]">
              <TextField
                label={t('safety.barTitle')}
                value={appearance.warningBar.title}
                onChange={(event) => updateBar({ title: event.target.value })}
                placeholder={t('safety.barTitlePlaceholder')}
              />
              <TextField
                label={t('safety.barMessage')}
                value={appearance.warningBar.message}
                onChange={(event) => updateBar({ message: event.target.value })}
                placeholder={t('safety.barMessagePlaceholder')}
              />
            </div>
            <p className="text-ui-sm break-words text-fg-muted">
              {t('safety.variables')} <code className="font-mono">{t('safety.variableList')}</code>
            </p>
            <WarningBarPreview config={connection.config} appearance={appearance} />
          </>
        )}
      </div>

      <Switch
        checked={appearance.readOnlyByDefault}
        onCheckedChange={(readOnlyByDefault) => update({ readOnlyByDefault })}
        label={t('safety.readOnly')}
        description={t('safety.readOnlyHint')}
      />
      <Switch
        checked={appearance.typedConfirmation}
        onCheckedChange={(typedConfirmation) => update({ typedConfirmation })}
        label={t('safety.typedConfirmation')}
      />
      {error && (
        <p role="alert" className="break-words text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
