import { readableTextColor } from './color'
import {
  CONNECTION_COLORS,
  type AppearanceConfig,
  type Environment,
  type WarningBarColor
} from '../types/connection'

/**
 * Warning bar colour of each environment (§13), used by "Same as environment": production
 * red, test orange, development green (palette colours) and a neutral grey for none.
 */
export const ENVIRONMENT_BAR_COLORS: Record<Environment, string> = {
  production: '#c0392b',
  test: '#d35400',
  development: '#1e8449',
  none: '#57606a'
}

/** The two non-palette choices, in the order the connection manager shows them. */
export const WARNING_BAR_COLOR_MODES = ['environment', 'connection'] as const

export function isWarningBarColor(value: unknown): value is WarningBarColor {
  return (
    (WARNING_BAR_COLOR_MODES as readonly unknown[]).includes(value) ||
    (CONNECTION_COLORS as readonly unknown[]).includes(value)
  )
}

type BarAppearance = Pick<AppearanceConfig, 'environment' | 'color' | 'warningBarColor'>

/** The bar's background: environment, connection (else environment) or a palette colour. */
export function warningBarBackground(appearance: BarAppearance): string {
  const choice = appearance.warningBarColor
  if (choice === 'connection') {
    return appearance.color ?? ENVIRONMENT_BAR_COLORS[appearance.environment]
  }
  if (choice === 'environment' || !isWarningBarColor(choice)) {
    return ENVIRONMENT_BAR_COLORS[appearance.environment]
  }
  return choice
}

/**
 * Background and text colour of the bar. The bar is solid and looks the same in both
 * themes; the text is black or white, whichever contrasts more (>= 4.5:1 for every
 * colour offered, covered by tests).
 */
export function warningBarColors(appearance: BarAppearance): {
  background: string
  foreground: string
} {
  const background = warningBarBackground(appearance)
  return { background, foreground: readableTextColor(background) }
}
