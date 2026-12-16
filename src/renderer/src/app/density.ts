import { DEFAULT_SETTINGS, type Density } from '@shared/types/settings'
import { useSettingsStore } from '../features/settings/settings-store'

/**
 * Row density (Settings › Appearance › Density). Rows laid out by CSS use the density
 * tokens of styles.css (`h-row`, `py-row-y`), switched by `data-density` on <html>.
 * Virtualized trees and tables need their row height in px: `rowHeight` gives it, compact
 * rows being COMPACT_ROW_REDUCTION_PX shorter, the same as the `--spacing-row-y` tokens
 * (2 × 2 px of padding).
 */
export const COMPACT_ROW_REDUCTION_PX = 4

/** Height in px of a virtualized row whose comfortable height is `comfortable`. */
export function rowHeight(comfortable: number, density: Density): number {
  return density === 'compact' ? comfortable - COMPACT_ROW_REDUCTION_PX : comfortable
}

/** Sets `data-density` on <html>, which switches the density tokens of styles.css. */
export function applyDensity(density: Density): void {
  document.documentElement.dataset['density'] = density
}

/** The current density, from the settings (the default until they are loaded). */
export function useDensity(): Density {
  return useSettingsStore((state) => state.settings?.density) ?? DEFAULT_SETTINGS.density
}

/** Height in px of a virtualized row at the current density. */
export function useRowHeight(comfortable: number): number {
  return rowHeight(comfortable, useDensity())
}
