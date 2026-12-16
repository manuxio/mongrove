import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PROJECT_ISSUES_URL,
  PROJECT_LICENSE,
  PROJECT_LICENSE_URL,
  PROJECT_RELEASES_URL,
  PROJECT_URL
} from '@shared/project'
import { BrandLogo } from '../../components/ui/BrandLogo'
import { UpdateCheckPanel } from '../updates/UpdateCheckPanel'
import { SettingsSection } from './SettingRow'
import { TechnicalDetails } from './TechnicalDetails'
import { useAppInfo } from './useAppInfo'

/** A person's name: the same in every language, passed to the translated sentence. */
const DEVELOPER = 'Antonino Emanuele Cappelleri'

/**
 * Settings › About (features/branding.md): logo, version, credits, the update check
 * (desktop), project links and licence, and the technical details for bug reports.
 */
export function AboutSection(): React.JSX.Element {
  const { t } = useTranslation(['settings', 'layout'])
  const info = useAppInfo()
  const fallback = info === undefined ? t('about.loading') : t('about.unavailable')

  return (
    <SettingsSection title={t('nav.about')}>
      <div className="flex flex-col items-center gap-4 pt-3 pb-6 text-center">
        <BrandLogo variant="vertical" className="h-32" />
        <div className="flex flex-col items-center gap-1">
          <p className="m-0 text-title font-semibold select-text">
            {info ? t('about.versionLine', { version: info.version }) : fallback}
          </p>
          <p className="m-0 text-fg-muted">{t('about.developedBy', { name: DEVELOPER })}</p>
        </div>
        <nav
          aria-label={t('about.links.label')}
          className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1"
        >
          <ExternalLink href={PROJECT_URL}>{t('about.links.homepage')}</ExternalLink>
          <ExternalLink href={PROJECT_ISSUES_URL}>{t('about.links.reportIssue')}</ExternalLink>
          <ExternalLink href={PROJECT_RELEASES_URL}>{t('about.links.releaseNotes')}</ExternalLink>
        </nav>
        <p className="m-0 text-ui-sm text-fg-muted">
          {t('about.license')}{' '}
          <ExternalLink href={PROJECT_LICENSE_URL}>{PROJECT_LICENSE}</ExternalLink>
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {/* The update check exists only in the desktop app (features/update-check.md). */}
        {info?.mode === 'desktop' && <UpdateCheckPanel />}
        <TechnicalDetails info={info} />
      </div>
    </SettingsSection>
  )
}

/**
 * A link to the project on GitHub. Desktop: the window's link handler opens https URLs in the
 * system browser (never inside the app); server mode: a new browser tab.
 */
function ExternalLink({
  href,
  children
}: {
  href: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-chip font-medium text-accent-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {children}
    </a>
  )
}
