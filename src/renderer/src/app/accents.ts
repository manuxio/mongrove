import type { AccentId } from '@shared/types/settings'

/** The accent tokens of app/styles.css that a preset sets (`--mg-<name>`). */
export const ACCENT_TOKENS = [
  'accent',
  'accent-hover',
  'accent-fg',
  'accent-subtle',
  'accent-text',
  'focus'
] as const
export type AccentToken = (typeof ACCENT_TOKENS)[number]

export type AccentPalette = Record<AccentToken, string>

export interface AccentPreset {
  light: AccentPalette
  dark: AccentPalette
}

/** CSS that overrides the accent tokens of styles.css with a preset, in both themes. */
export function accentCss(id: AccentId): string {
  const preset = ACCENTS[id]
  const block = (palette: AccentPalette): string =>
    ACCENT_TOKENS.map((token) => `--mg-${token}: ${palette[token]};`).join(' ')
  // `html:root` outranks both `:root` and `.dark` of styles.css whatever the load order.
  return `html:root { ${block(preset.light)} } html:root.dark { ${block(preset.dark)} }`
}

/*
 * Every preset × theme is checked in accents.test.ts against the surfaces of styles.css:
 *   accent-fg on accent and accent-hover >= 4.5:1,
 *   accent-text on surface, surface-muted, panel and accent-subtle >= 4.5:1,
 *   focus against surface >= 3:1 (non-text, WCAG 1.4.11).
 * `green` is the original Mongrove palette and must match the defaults in styles.css.
 */
export const ACCENTS: Record<AccentId, AccentPreset> = {
  green: {
    light: {
      accent: '#1a7350',
      'accent-hover': '#155f42',
      'accent-fg': '#ffffff',
      'accent-subtle': '#e1f3ea',
      'accent-text': '#146043',
      focus: '#2f8f68'
    },
    dark: {
      accent: '#34c38f',
      'accent-hover': '#4ed1a0',
      'accent-fg': '#062519',
      'accent-subtle': '#17392c',
      'accent-text': '#6fdcb2',
      focus: '#4ed1a0'
    }
  },
  teal: {
    light: {
      accent: '#0f766e',
      'accent-hover': '#115e59',
      'accent-fg': '#ffffff',
      'accent-subtle': '#ccfbf1',
      'accent-text': '#115e59',
      focus: '#0d9488'
    },
    dark: {
      accent: '#2dd4bf',
      'accent-hover': '#5eead4',
      'accent-fg': '#042f2e',
      'accent-subtle': '#1d3534',
      'accent-text': '#5eead4',
      focus: '#5eead4'
    }
  },
  blue: {
    light: {
      accent: '#1d4ed8',
      'accent-hover': '#1e40af',
      'accent-fg': '#ffffff',
      'accent-subtle': '#dbeafe',
      'accent-text': '#1e40af',
      focus: '#2563eb'
    },
    dark: {
      accent: '#60a5fa',
      'accent-hover': '#93c5fd',
      'accent-fg': '#0b1a3a',
      'accent-subtle': '#202d3e',
      'accent-text': '#93c5fd',
      focus: '#93c5fd'
    }
  },
  indigo: {
    light: {
      accent: '#4338ca',
      'accent-hover': '#3730a3',
      'accent-fg': '#ffffff',
      'accent-subtle': '#e0e7ff',
      'accent-text': '#3730a3',
      focus: '#4f46e5'
    },
    dark: {
      accent: '#818cf8',
      'accent-hover': '#a5b4fc',
      'accent-fg': '#14123a',
      'accent-subtle': '#242a3d',
      'accent-text': '#a5b4fc',
      focus: '#a5b4fc'
    }
  },
  purple: {
    light: {
      accent: '#7e22ce',
      'accent-hover': '#6b21a8',
      'accent-fg': '#ffffff',
      'accent-subtle': '#f3e8ff',
      'accent-text': '#6b21a8',
      focus: '#9333ea'
    },
    dark: {
      accent: '#c084fc',
      'accent-hover': '#d8b4fe',
      'accent-fg': '#2a0548',
      'accent-subtle': '#2f293e',
      'accent-text': '#d8b4fe',
      focus: '#d8b4fe'
    }
  },
  pink: {
    light: {
      accent: '#be185d',
      'accent-hover': '#9d174d',
      'accent-fg': '#ffffff',
      'accent-subtle': '#fce7f3',
      'accent-text': '#9d174d',
      focus: '#db2777'
    },
    dark: {
      accent: '#f472b6',
      'accent-hover': '#f9a8d4',
      'accent-fg': '#3d0519',
      'accent-subtle': '#392632',
      'accent-text': '#f9a8d4',
      focus: '#f9a8d4'
    }
  },
  orange: {
    light: {
      accent: '#c2410c',
      'accent-hover': '#9a3412',
      'accent-fg': '#ffffff',
      'accent-subtle': '#ffedd5',
      'accent-text': '#9a3412',
      focus: '#ea580c'
    },
    dark: {
      accent: '#fb923c',
      'accent-hover': '#fdba74',
      'accent-fg': '#431407',
      'accent-subtle': '#392b22',
      'accent-text': '#fdba74',
      focus: '#fdba74'
    }
  },
  amber: {
    light: {
      accent: '#b45309',
      'accent-hover': '#92400e',
      'accent-fg': '#ffffff',
      'accent-subtle': '#fef3c7',
      'accent-text': '#92400e',
      focus: '#d97706'
    },
    dark: {
      accent: '#fbbf24',
      'accent-hover': '#fcd34d',
      'accent-fg': '#451a03',
      'accent-subtle': '#383223',
      'accent-text': '#fcd34d',
      focus: '#fcd34d'
    }
  }
}
