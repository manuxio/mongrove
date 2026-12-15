import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MCP_TOKEN_DEFAULT_DAYS,
  MCP_TOKEN_NAME_MAX,
  type CreateMcpTokenResponse
} from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { useErrorText } from '../connections/error-text'
import { useConnectionsStore } from '../connections/store'
import { Checkbox } from './Checkbox'
import { TOKEN_EXPIRY_DAYS, tokenNameError } from './mcp-settings'

/** "New token": name, expiry, read only and an optional connection restriction. */
export function TokenForm({
  onCreated,
  onCancel
}: {
  onCreated: (created: CreateMcpTokenResponse) => void
  onCancel: () => void
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const connections = useConnectionsStore((state) => state.saved)
  const [name, setName] = useState('')
  const [days, setDays] = useState<string>(String(MCP_TOKEN_DEFAULT_DAYS))
  const [readOnly, setReadOnly] = useState(false)
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [selected, setSelected] = useState<string[]>([])
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const nameError = tokenNameError(name)
  const scopeError = scope === 'selected' && selected.length === 0
  const canSubmit = !busy && nameError === null && !scopeError

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    try {
      const created = await window.api.mcp.createToken({
        name: name.trim(),
        expiresInDays: Number(days),
        readOnly,
        connectionIds: scope === 'all' ? null : selected
      })
      onCreated(created)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4 rounded-panel border border-border bg-surface-muted/40 p-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-wrap gap-4">
        <TextField
          label={t('tokens.name')}
          value={name}
          maxLength={MCP_TOKEN_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          error={touched && nameError ? t(`tokens.nameError.${nameError}`) : undefined}
          placeholder={t('tokens.namePlaceholder')}
          className="min-w-56 flex-1"
          autoFocus
        />
        <Select
          label={t('tokens.expiry')}
          value={days}
          onChange={setDays}
          options={TOKEN_EXPIRY_DAYS.map((value) => ({
            value: String(value),
            label: t('tokens.expiryDays', { count: value })
          }))}
          className="w-44"
        />
      </div>
      <Switch
        checked={readOnly}
        onCheckedChange={setReadOnly}
        label={t('tokens.readOnly')}
        description={t('tokens.readOnlyHint')}
      />
      <div className="flex flex-col gap-2">
        <span className="text-fg-muted">{t('tokens.connections')}</span>
        <SegmentedControl
          ariaLabel={t('tokens.connections')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: t('tokens.allConnections') },
            { value: 'selected', label: t('tokens.selectedConnections') }
          ]}
        />
        {scope === 'selected' && (
          <div className="flex max-h-44 flex-col overflow-auto rounded-control border border-border bg-surface px-3 py-1">
            {connections.length === 0 ? (
              <p className="py-1 text-fg-muted">{t('tokens.noConnections')}</p>
            ) : (
              connections.map((connection) => (
                <Checkbox
                  key={connection.config.id}
                  label={connection.config.name}
                  checked={selected.includes(connection.config.id)}
                  onChange={(checked) =>
                    setSelected((current) =>
                      checked
                        ? [...current, connection.config.id]
                        : current.filter((id) => id !== connection.config.id)
                    )
                  }
                />
              ))
            )}
          </div>
        )}
        {touched && scopeError && (
          <InlineStatus tone="danger">{t('tokens.selectConnection')}</InlineStatus>
        )}
      </div>
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('tokens.createError', { error: errorText(error) })}
        </InlineStatus>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="subtle" onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('tokens.create')}
        </Button>
      </div>
    </form>
  )
}
