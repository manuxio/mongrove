import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONNECTION_COLORS } from '@shared/types/connection'
import {
  WORKSPACE_COLOR_STYLES,
  WORKSPACE_TINT_MAX,
  WORKSPACE_TINT_MIN,
  WORKSPACE_TINT_STEP,
  type SettingsPatch,
  type WorkspaceColorSettings
} from '@shared/types/settings'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { tintStrengthsFor } from '../environment/tint'
import { useActiveConnectionAppearance } from '../environment/useActiveConnectionAppearance'
import { SettingRow } from './SettingRow'
import { useIsDarkTheme } from './useIsDarkTheme'
import { WorkspaceColorPreview } from './WorkspaceColorPreview'

interface WorkspaceColorSettingProps {
  value: WorkspaceColorSettings
  update: (patch: SettingsPatch) => void
}

/**
 * "Connection colour in the workspace": style (none / line / border / tint), tint strength
 * and a live preview with a choice of palette colours. Changes also apply at once to the
 * real workspace when the active tab's connection shows its colour.
 */
export function WorkspaceColorSetting({
  value,
  update
}: WorkspaceColorSettingProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const id = useId()
  const isDark = useIsDarkTheme()
  const activeColor = useActiveConnectionAppearance()?.appearance.color
  const [color, setColor] = useState<string>(activeColor ?? CONNECTION_COLORS[0])

  const isTint = value.style === 'tint'
  const applied = Math.round(
    tintStrengthsFor(color, value.strength)[isDark ? 'dark' : 'light'] * 100
  )
  const limited = isTint && applied < value.strength
  const strengthText = t('workspaceColor.strengthValue', { value: value.strength / 100 })

  return (
    <SettingRow label={t('workspaceColor.label')} hint={t('workspaceColor.hint')} alignTop>
      {() => (
        <div className="flex max-w-md flex-col items-start gap-3">
          <SegmentedControl
            ariaLabel={t('workspaceColor.label')}
            value={value.style}
            onChange={(style) => update({ workspaceColor: { style } })}
            options={WORKSPACE_COLOR_STYLES.map((style) => ({
              value: style,
              label: t(`workspaceColor.styles.${style}`)
            }))}
          />
          <div className="grid w-full grid-cols-[max-content_minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-3 text-ui-sm">
            <span id={`${id}-strength`} className={`text-fg-muted ${isTint ? '' : 'opacity-60'}`}>
              {t('workspaceColor.strength')}
            </span>
            <input
              type="range"
              aria-labelledby={`${id}-strength`}
              aria-valuetext={strengthText}
              min={WORKSPACE_TINT_MIN}
              max={WORKSPACE_TINT_MAX}
              step={WORKSPACE_TINT_STEP}
              value={value.strength}
              disabled={!isTint}
              onChange={(event) =>
                update({ workspaceColor: { strength: Number(event.target.value) } })
              }
              className="h-4 w-full min-w-0 accent-accent disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span
              className={`text-right text-fg tabular-nums ${isTint ? '' : 'text-fg-muted opacity-60'}`}
            >
              {strengthText}
            </span>
            <span className="text-fg-muted">{t('workspaceColor.preview')}</span>
            <div
              role="radiogroup"
              aria-label={t('workspaceColor.previewColor')}
              className="col-span-2 flex items-center gap-2"
            >
              {CONNECTION_COLORS.map((swatch, index) => {
                const selected = swatch === color
                const name = t('workspaceColor.colorOption', { index: index + 1 })
                return (
                  <button
                    key={swatch}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={name}
                    title={name}
                    onClick={() => setColor(swatch)}
                    style={{ backgroundColor: swatch }}
                    className={`size-4 rounded-full ${selected ? 'ring-2 ring-fg ring-offset-2 ring-offset-surface' : ''}`}
                  />
                )
              })}
            </div>
          </div>
          <WorkspaceColorPreview style={value.style} strength={value.strength} color={color} />
          {limited && (
            <p role="status" className="text-ui-sm text-fg-muted">
              {t('workspaceColor.limited', { value: applied / 100 })}
            </p>
          )}
        </div>
      )}
    </SettingRow>
  )
}
