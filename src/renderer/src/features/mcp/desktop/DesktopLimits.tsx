import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MCP_MAX_DOCUMENTS_CHOICES,
  MCP_MAX_PORT,
  MCP_MAX_RESPONSE_CHOICES,
  MCP_MIN_PORT,
  MCP_TIME_LIMIT_CHOICES,
  type McpDesktopLimits,
  type McpDesktopStatus
} from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { useFormat } from '@renderer/lib/i18n'
import { useErrorText } from '../../connections/error-text'
import { sizeParts } from './desktop-config'
import { useMcpDesktopStore } from './desktop-store'

/** The current value first when it is not one of the choices (set by an older version). */
function choices(list: readonly number[], current: number): number[] {
  return list.includes(current) ? [...list] : [...list, current].sort((a, b) => a - b)
}

/** Port of the HTTP server and the limits of every result (mockup 17, bottom row). */
export function DesktopLimits({ status }: { status: McpDesktopStatus }): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const { formatNumber } = useFormat()
  const errorText = useErrorText()
  const update = useMcpDesktopStore((state) => state.update)
  const [port, setPort] = useState(String(status.port))
  const [error, setError] = useState<unknown>(null)
  const portNumber = Number(port)
  const portValid = /^\d+$/.test(port) && portNumber >= MCP_MIN_PORT && portNumber <= MCP_MAX_PORT

  const save = (change: Parameters<typeof update>[0]): void => {
    setError(null)
    update(change).catch(setError)
  }
  const setLimit = (key: keyof McpDesktopLimits, value: number): void =>
    save({ limits: { [key]: value } })

  const size = (bytes: number): string => {
    const { value, unit } = sizeParts(bytes)
    return t(`desktop.limits.${unit}`, { value: formatNumber(value) })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (portValid && portNumber !== status.port) save({ port: portNumber })
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-ui-sm text-fg-muted">{t('desktop.port.label')}</span>
            <Input
              value={port}
              inputMode="numeric"
              mono
              invalid={!portValid}
              onChange={(event) => setPort(event.target.value.trim())}
              className="h-control w-24"
            />
          </label>
          <Button type="submit" disabled={!portValid || portNumber === status.port}>
            {t('desktop.port.apply')}
          </Button>
        </form>
        <span className="pb-2 font-semibold text-fg">{t('desktop.limits.title')}</span>
        <LimitSelect
          label={t('desktop.limits.maxDocuments')}
          value={status.limits.maxDocuments}
          options={choices(MCP_MAX_DOCUMENTS_CHOICES, status.limits.maxDocuments)}
          format={(value) => formatNumber(value)}
          onChange={(value) => setLimit('maxDocuments', value)}
        />
        <LimitSelect
          label={t('desktop.limits.maxResponse')}
          value={status.limits.maxResponseBytes}
          options={choices(MCP_MAX_RESPONSE_CHOICES, status.limits.maxResponseBytes)}
          format={size}
          onChange={(value) => setLimit('maxResponseBytes', value)}
        />
        <LimitSelect
          label={t('desktop.limits.timeout')}
          value={status.limits.maxTimeMS}
          options={choices(MCP_TIME_LIMIT_CHOICES, status.limits.maxTimeMS)}
          format={(ms) => t('desktop.limits.seconds', { count: ms / 1000 })}
          onChange={(value) => setLimit('maxTimeMS', value)}
        />
      </div>
      {!portValid && (
        <InlineStatus tone="danger" role="alert">
          {t('desktop.port.invalid', { min: MCP_MIN_PORT, max: MCP_MAX_PORT })}
        </InlineStatus>
      )}
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('desktop.saveError', { error: errorText(error) })}
        </InlineStatus>
      )}
    </div>
  )
}

function LimitSelect({
  label,
  value,
  options,
  format,
  onChange
}: {
  label: string
  value: number
  options: number[]
  format: (value: number) => string
  onChange: (value: number) => void
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-ui-sm text-fg-muted">{label}</span>
      <NativeSelect
        ariaLabel={label}
        value={String(value)}
        onChange={(next) => onChange(Number(next))}
        options={options.map((option) => ({ value: String(option), label: format(option) }))}
        className="w-28"
      />
    </label>
  )
}
