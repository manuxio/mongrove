import { useTranslation } from 'react-i18next'
import { Dialog } from '@renderer/components/ui/Dialog'
import { useFormat } from '@renderer/lib/i18n'
import { downloadUrl, useUpdatesStore } from './updates-store'

const LINK_BUTTON =
  'inline-flex min-h-control shrink-0 items-center justify-center rounded-control border px-3 py-0.5 font-medium transition-colors'

/**
 * "What's new": the release notes as published on GitHub (not translated), shown as plain
 * text, with links to the release page and the installer. Nothing is downloaded by Mongrove.
 */
export function ReleaseNotesDialog(): React.JSX.Element | null {
  const { t } = useTranslation(['updates', 'layout'])
  const { formatDateTime } = useFormat()
  const open = useUpdatesStore((state) => state.notesOpen)
  const setOpen = useUpdatesStore((state) => state.setNotesOpen)
  const release = useUpdatesStore((state) => state.status?.release ?? null)
  if (!release) return null

  const published = release.publishedAt ? new Date(release.publishedAt) : null
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      size="lg"
      title={t('notes.title', { app: t('layout:appName'), version: release.version })}
      {...(published && !Number.isNaN(published.getTime())
        ? {
            description: t('notes.published', {
              date: formatDateTime(published, { dateStyle: 'long' })
            })
          }
        : {})}
      footer={
        <>
          <a
            href={release.pageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`${LINK_BUTTON} border-border-strong bg-surface text-fg hover:bg-hover`}
          >
            {t('notes.openPage')}
          </a>
          <a
            href={downloadUrl(release)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${LINK_BUTTON} border-transparent bg-accent text-accent-fg hover:bg-accent-hover`}
          >
            {t('notice.download')}
          </a>
        </>
      }
    >
      <h3 className="mb-2 font-semibold break-words">{release.name}</h3>
      {release.notes.trim() ? (
        <pre className="m-0 max-h-[50vh] overflow-auto rounded-control border border-border bg-surface-muted p-3 font-mono text-ui-sm break-words whitespace-pre-wrap select-text">
          {release.notes}
        </pre>
      ) : (
        <p className="text-fg-muted">{t('notes.empty')}</p>
      )}
      <p className="mt-3 text-ui-sm text-fg-muted">{t('notes.manualInstall')}</p>
    </Dialog>
  )
}
