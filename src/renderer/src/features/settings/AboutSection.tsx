import { useTranslation } from 'react-i18next'
import { BrandLogo } from '../../components/ui/BrandLogo'
import { UpdateCheckPanel } from '../updates/UpdateCheckPanel'
import { SettingsSection } from './SettingRow'
import { useAppInfo } from './useAppInfo'

const KNOWN_PLATFORMS = ['win32', 'darwin', 'linux'] as const

/** A person's name: the same in every language, passed to the translated sentence. */
const DEVELOPER = 'Antonino Emanuele Cappelleri'

/** Mongrove logo, credits, version and platform. */
export function AboutSection(): React.JSX.Element {
  const { t } = useTranslation(['settings', 'layout'])
  const info = useAppInfo()
  const fallback = info === undefined ? t('about.loading') : t('about.unavailable')
  const platform = info ? KNOWN_PLATFORMS.find((p) => p === info.platform) : undefined

  return (
    <SettingsSection title={t('nav.about')}>
      <div className="flex flex-col items-start gap-3 py-3">
        <BrandLogo variant="vertical" className="h-24" />
        <p className="m-0 text-fg-muted">{t('about.developedBy', { name: DEVELOPER })}</p>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 py-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <dt className="text-fg-muted">{t('about.version')}</dt>
        <dd className="m-0 font-mono select-text">
          {info ? `${t('layout:appName')} ${info.version}` : fallback}
        </dd>
        <dt className="text-fg-muted">{t('about.platform')}</dt>
        <dd className="m-0 select-text">
          {info ? (platform ? t(`about.platforms.${platform}`) : info.platform) : fallback}
        </dd>
      </dl>
      {info?.mode === 'desktop' && <UpdateCheckPanel />}
    </SettingsSection>
  )
}
