import { useTranslation } from 'react-i18next'
import horizontalDark from '@brand/logo-horizontal-dark.svg'
import horizontalLight from '@brand/logo-horizontal-light.svg'
import verticalDark from '@brand/logo-vertical-dark.svg'
import verticalLight from '@brand/logo-vertical-light.svg'
import { useIsDarkTheme } from '../../features/environment/useIsDarkTheme'

const LOGOS = {
  horizontal: { light: horizontalLight, dark: horizontalDark },
  vertical: { light: verticalLight, dark: verticalDark }
} as const

interface BrandLogoProps {
  /** Horizontal: symbol and wordmark side by side. Vertical: symbol above the wordmark. */
  variant: keyof typeof LOGOS
  /** Size it with a height class (`h-8`); the width follows. */
  className?: string
  /** Decorative copies (previews) are hidden from assistive technology. */
  decorative?: boolean
}

/** The Mongrove logo (build/brand), in the variant for the current theme. */
export function BrandLogo({ variant, className, decorative }: BrandLogoProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const dark = useIsDarkTheme()
  return (
    <img
      src={LOGOS[variant][dark ? 'dark' : 'light']}
      alt={decorative ? '' : t('brand.logoAlt')}
      draggable={false}
      className={`block w-auto select-none ${className ?? ''}`}
    />
  )
}
