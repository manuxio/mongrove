import { useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WORKSPACE_COLOR_STYLES,
  WORKSPACE_TINT_MAX,
  WORKSPACE_TINT_MIN,
  WORKSPACE_TINT_STEP,
  type Environment,
  type SavedConnection
} from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { tintStrengthsFor } from '../environment/tint'
import { useIsDarkTheme } from '../environment/useIsDarkTheme'
import { WorkspaceColorPreview } from '../environment/WorkspaceColorPreview'
import { isDraftDirty, useAppearanceDraft } from './appearance-draft'
import { ColorPicker } from './ColorPicker'
import { useErrorText } from './error-text'
import { WarningBarColorPicker } from './WarningBarColorPicker'
import { useWarningBarSample, WarningBarPreview } from './WarningBarPreview'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'

const ENVIRONMENTS: readonly Environment[] = ['production', 'test', 'development', 'none']

/**
 * "Safety and appearance" (§13), edited inline in the connection manager on a draft
 * (useAppearanceDraft): nothing is saved, and the workspace does not change, until Save.
 * The previews show the draft live. The manager asks to save or discard unsaved changes
 * before leaving the connection. Render with `key={connection id}`.
 */
export function SafetyAppearance({
  connection
}: {
  connection: SavedConnection
}): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const id = useId()
  const isDark = useIsDarkTheme()
  const draftState = useAppearanceDraft()
  const { load, update, discard, save } = draftState

  useEffect(() => {
    load(connection)
  }, [connection, load])

  const ownDraft = draftState.connectionId === connection.config.id && draftState.draft !== null
  const appearance = ownDraft && draftState.draft ? draftState.draft : connection.config.appearance
  const dirty = ownDraft && isDraftDirty(draftState)
  const { saving } = draftState
  const error = ownDraft && draftState.error ? errorText(draftState.error) : null

  const { style, strength } = appearance.workspaceColor
  const hasColor = appearance.color !== null
  const isTint = style === 'tint' && hasColor
  const applied = appearance.color
    ? Math.round(tintStrengthsFor(appearance.color, strength)[isDark ? 'dark' : 'light'] * 100)
    : strength
  const limited = isTint && applied < strength
  const strengthText = t('safety.strengthValue', { value: strength / 100 })

  const sample = useWarningBarSample(connection.config, appearance)
  const bar = appearance.warningBar

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-lg border border-border p-4"
    >
      <h3 id={`${id}-title`} className="font-semibold">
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
        <span id={`${id}-color`} className="text-fg-muted">
          {t('safety.color')}
        </span>
        <ColorPicker
          labelId={`${id}-color`}
          value={appearance.color}
          onChange={(color) => update({ color })}
        />
        <span id={`${id}-workspace`} className="self-start pt-1 text-fg-muted">
          {t('safety.workspace')}
        </span>
        <div className="flex flex-col items-start gap-1">
          <SegmentedControl
            ariaLabel={t('safety.workspace')}
            value={hasColor ? style : 'none'}
            onChange={(next) => update({ workspaceColor: { style: next } })}
            disabled={!hasColor}
            options={WORKSPACE_COLOR_STYLES.map((option) => ({
              value: option,
              label: t(`safety.workspaceStyles.${option}`)
            }))}
          />
          <span className="text-ui-sm break-words text-fg-muted">
            {hasColor ? t('safety.workspaceHint') : t('safety.workspaceNeedsColor')}
          </span>
        </div>
        {isTint && (
          <>
            <span id={`${id}-strength`} className="text-fg-muted">
              {t('safety.strength')}
            </span>
            <div className="flex max-w-md items-center gap-3">
              <input
                type="range"
                aria-labelledby={`${id}-strength`}
                aria-valuetext={strengthText}
                min={WORKSPACE_TINT_MIN}
                max={WORKSPACE_TINT_MAX}
                step={WORKSPACE_TINT_STEP}
                value={strength}
                onChange={(event) =>
                  update({ workspaceColor: { strength: Number(event.target.value) } })
                }
                className="h-4 min-w-0 flex-1 accent-accent"
              />
              <span className="w-10 shrink-0 text-right text-ui-sm text-fg tabular-nums">
                {strengthText}
              </span>
            </div>
          </>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-border p-3">
        <Switch
          checked={bar.enabled}
          onCheckedChange={(enabled) => update({ warningBar: { enabled } })}
          label={t('safety.warningBar')}
        />
        {bar.enabled && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(8rem,1fr)_2fr]">
              <TextField
                label={t('safety.barTitle')}
                value={bar.title}
                onChange={(event) => update({ warningBar: { title: event.target.value } })}
                placeholder={t('safety.barTitlePlaceholder')}
              />
              <TextField
                label={t('safety.barMessage')}
                value={bar.message}
                onChange={(event) => update({ warningBar: { message: event.target.value } })}
                placeholder={t('safety.barMessagePlaceholder')}
              />
            </div>
            <p className="text-ui-sm break-words text-fg-muted">
              {t('safety.variables')} <code className="font-mono">{t('safety.variableList')}</code>
            </p>
            <div className="flex flex-col gap-2">
              <span id={`${id}-bar-color`} className="text-fg-muted">
                {t('safety.barColor')}
              </span>
              <WarningBarColorPicker
                labelId={`${id}-bar-color`}
                appearance={appearance}
                onChange={(warningBarColor) => update({ warningBarColor })}
              />
            </div>
            <WarningBarPreview config={connection.config} appearance={appearance} />
          </>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-fg-muted">{t('safety.preview')}</span>
        <WorkspaceColorPreview
          style={hasColor ? style : 'none'}
          strength={strength}
          color={appearance.color}
          warningBar={bar.enabled ? sample : null}
        />
        {limited && (
          <p role="status" className="text-ui-sm text-fg-muted">
            {t('safety.limited', { value: applied / 100 })}
          </p>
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

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        <div aria-live="polite" className="mr-auto min-w-0 break-words">
          {error ? (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          ) : (
            dirty && (
              <span className="inline-flex items-center gap-1.5 text-ui-sm text-fg-muted">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                {t('safety.unsaved')}
              </span>
            )
          )}
        </div>
        <Button variant="subtle" onClick={discard} disabled={!dirty || saving}>
          {t('safety.discard')}
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? t('safety.saving') : t('safety.save')}
        </Button>
      </div>
    </section>
  )
}
