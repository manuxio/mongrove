import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { connectionHostSummary } from '@shared/connections/label'
import type { ExportFormat } from '@shared/types/connection-transfer'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import { useIsServerMode } from '@renderer/platform/mode'
import { EnvironmentBadge } from '../EnvironmentBadge'
import { useErrorText } from '../error-text'
import { useConnectionsStore } from '../store'
import { downloadText } from './download'

export interface ExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Export connections (features/connection-import-export.md). */
export function ExportDialog({ open, onOpenChange }: ExportDialogProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('export.title')}
      size="lg"
      layout="custom"
    >
      {open && <ExportForm onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function ExportForm({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  const serverMode = useIsServerMode()
  const saved = useConnectionsStore((state) => state.saved)
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(saved.map((c) => c.config.id))
  )
  const [format, setFormat] = useState<ExportFormat>('mongrove')
  const [withPasswords, setWithPasswords] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const chosen = saved.filter((c) => selected.has(c.config.id))
  const sshCount = chosen.filter((c) => c.config.ssh.enabled).length
  const includeCredentials = format === 'uriList' && withPasswords && !serverMode

  const toggle = (id: string, on: boolean): void => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    setSelected(next)
  }

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.connectionTransfer.export({
        connectionIds: chosen.map((c) => c.config.id),
        format,
        includeCredentials
      })
      if (result.status === 'download') {
        downloadText(result.content, result.fileName, result.mimeType)
        setDone(t('export.downloaded', { count: result.count, fileName: result.fileName }))
      } else if (result.status === 'saved') {
        setDone(t('export.saved', { count: result.count, fileName: result.fileName }))
      }
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <>
        <DialogBody>
          <InlineStatus tone="success" role="status">
            {done}
          </InlineStatus>
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={onClose} autoFocus>
            {t('export.close')}
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <SegmentedControl<ExportFormat>
              value={format}
              onChange={setFormat}
              ariaLabel={t('export.format')}
              options={[
                { value: 'mongrove', label: t('export.formats.mongrove') },
                { value: 'uriList', label: t('export.formats.uriList') }
              ]}
            />
            <p className="text-ui-sm break-words text-fg-muted">
              {t(format === 'mongrove' ? 'export.mongroveHint' : 'export.uriListHint')}
            </p>
          </div>
          {format === 'uriList' && sshCount > 0 && (
            <InlineStatus tone="neutral">{t('export.sshNote', { count: sshCount })}</InlineStatus>
          )}
          {format === 'uriList' && !serverMode && (
            <div className="flex flex-col gap-2">
              <Switch
                checked={withPasswords}
                onCheckedChange={setWithPasswords}
                label={t('export.includePasswords')}
                description={t('export.includePasswordsHint')}
              />
              {withPasswords && (
                <InlineStatus tone="warning" role="alert">
                  {t('export.passwordsWarning')}
                </InlineStatus>
              )}
            </div>
          )}
          <div className="flex flex-col rounded-control border border-border">
            <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
              <span className="min-w-0 flex-1 font-medium">
                {t('export.selected', { count: chosen.length, total: saved.length })}
              </span>
              <Button
                size="sm"
                variant="subtle"
                onClick={() => setSelected(new Set(saved.map((c) => c.config.id)))}
              >
                {t('export.selectAll')}
              </Button>
              <Button size="sm" variant="subtle" onClick={() => setSelected(new Set())}>
                {t('export.selectNone')}
              </Button>
            </div>
            <ul aria-label={t('export.listLabel')} className="max-h-64 overflow-auto py-1">
              {saved.map(({ config }) => {
                const address = connectionHostSummary(config)
                const id = `export-${config.id}`
                return (
                  <li key={config.id} className="flex min-w-0 items-center gap-3 px-3 py-1">
                    <input
                      id={id}
                      type="checkbox"
                      checked={selected.has(config.id)}
                      onChange={(event) => toggle(config.id, event.target.checked)}
                      className="size-4 shrink-0 accent-accent"
                    />
                    <EnvironmentBadge environment={config.appearance.environment} />
                    <label htmlFor={id} className="min-w-0 truncate">
                      {config.name}
                    </label>
                    <span className="min-w-0 flex-1 truncate text-right font-mono text-ui-sm text-fg-muted">
                      {[config.group, address].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      </DialogBody>
      <DialogFooter
        start={
          error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )
        }
      >
        <Button variant="subtle" onClick={onClose} disabled={busy}>
          {t('export.cancel')}
        </Button>
        <Button
          variant="primary"
          onClick={() => void submit()}
          disabled={busy || chosen.length === 0}
        >
          {busy ? t('export.exporting') : t('export.submit', { count: chosen.length })}
        </Button>
      </DialogFooter>
    </>
  )
}
