import { useEffect, useRef, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { AlertIcon, CheckIcon, ChevronDownIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { RefreshIcon } from '../results/icons'
import { CountdownRing, PauseIcon } from './CountdownRing'
import { CustomIntervalDialog } from './CustomIntervalDialog'
import { MAX_CONSECUTIVE_ERRORS } from './scheduler'
import { PRESET_INTERVALS_MS } from './setting'
import type { AutoRefreshControl } from './use-auto-refresh'
import { timeLeft, useIntervalText } from './use-interval-text'

const CHECKED = `${MENU_ITEM} data-[state=checked]:bg-accent-subtle`

/** Check mark of the chosen interval (keeps the labels aligned when absent). */
function Indicator(): React.JSX.Element {
  return (
    <span className="flex w-3.5 shrink-0 justify-center">
      <DropdownMenu.ItemIndicator>
        <CheckIcon className="size-3.5" />
      </DropdownMenu.ItemIndicator>
    </span>
  )
}
const OFF = 'off'
const CUSTOM = 'custom'

/** The current time, every 250 ms while `active` (the countdown ring). */
function useTicker(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const tick = (): void => setNow(Date.now())
    const frame = window.requestAnimationFrame(tick)
    const timer = window.setInterval(tick, 250)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearInterval(timer)
    }
  }, [active])
  return now
}

/**
 * Auto-refresh button of the result toolbar (features/auto-refresh.md): the interval with
 * a countdown ring while on, a spinner during a refresh; its menu chooses the interval,
 * pauses and resumes.
 */
export function AutoRefreshButton({ control }: { control: AutoRefreshControl }): React.JSX.Element {
  const { t } = useTranslation('results')
  const text = useIntervalText()
  const [customOpen, setCustomOpen] = useState(false)
  // Custom… was picked: the dialog opens once the menu has closed (and released the focus).
  const customPicked = useRef(false)
  const { state, disabledReason } = control
  const now = useTicker(state.status === 'waiting')
  const left = timeLeft(state, now)
  const stopped = state.status === 'stopped'
  const active = control.on || stopped
  const intervalMs = state.intervalMs ?? control.intervalMs

  let icon: React.ReactNode
  let tooltip: string
  if (disabledReason) {
    icon = <RefreshIcon className="size-3.5" />
    tooltip = t(`autoRefresh.disabled.${disabledReason}`)
  } else if (stopped) {
    icon = <AlertIcon className="size-3.5 text-danger" />
    tooltip = t('autoRefresh.tooltipStopped', { count: MAX_CONSECUTIVE_ERRORS })
  } else if (!control.on || intervalMs === null) {
    icon = <RefreshIcon className="size-3.5" />
    tooltip = t('autoRefresh.tooltipOff')
  } else if (state.status === 'running') {
    icon = <SpinnerIcon className="size-3.5 text-accent" />
    tooltip = t('autoRefresh.tooltipRunning', { interval: text.interval(intervalMs) })
  } else if (state.status === 'paused') {
    icon = <PauseIcon className="size-3.5" />
    const base = t('autoRefresh.tooltipPaused', { interval: text.interval(intervalMs) })
    tooltip = control.pauseReason
      ? `${base}. ${t(`autoRefresh.pausedBecause.${control.pauseReason}`)}`
      : base
  } else {
    icon = <CountdownRing fraction={(left ?? 0) / state.delayMs} className="size-3.5 text-accent" />
    tooltip = t('autoRefresh.tooltipOn', {
      interval: text.interval(intervalMs),
      remaining: text.remaining(left ?? 0)
    })
  }

  const selected = active && intervalMs !== null ? String(intervalMs) : OFF
  const custom = active && intervalMs !== null && !PRESET_INTERVALS_MS.includes(intervalMs)
  const onChoose = (value: string): void => {
    if (value === OFF) control.turnOff()
    else if (value === CUSTOM) customPicked.current = true
    else control.start(Number(value))
  }

  return (
    <>
      {/* A disabled button shows no tooltip: the wrapper carries it. */}
      <span title={disabledReason ? tooltip : undefined} className="inline-flex">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild disabled={disabledReason !== null}>
            <Button
              variant="ghost"
              size="sm"
              title={disabledReason ? undefined : tooltip}
              aria-label={`${t('autoRefresh.button')}: ${tooltip}`}
              className={active ? 'tabular-nums' : undefined}
            >
              {icon}
              <span>
                {active && intervalMs !== null
                  ? text.interval(intervalMs)
                  : t('autoRefresh.button')}
              </span>
              <ChevronDownIcon className="size-3" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              // Custom… opens its dialog once the menu is closed: the focus goes to the dialog field.
              onCloseAutoFocus={(event) => {
                if (!customPicked.current) return
                customPicked.current = false
                event.preventDefault()
                setCustomOpen(true)
              }}
              align="start"
              sideOffset={4}
              aria-label={t('autoRefresh.menuLabel')}
              className={MENU_CONTENT}
            >
              {active && (
                <>
                  {stopped || state.userPaused ? (
                    <DropdownMenu.Item className={MENU_ITEM} onSelect={control.resume}>
                      {t('autoRefresh.resume')}
                    </DropdownMenu.Item>
                  ) : (
                    <DropdownMenu.Item className={MENU_ITEM} onSelect={control.pause}>
                      {t('autoRefresh.pause')}
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Separator className={MENU_SEPARATOR} />
                </>
              )}
              {!active && control.intervalMs !== null && (
                <>
                  <DropdownMenu.Item className={MENU_ITEM} onSelect={control.resume}>
                    {t('autoRefresh.startAgain', { interval: text.interval(control.intervalMs) })}
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator className={MENU_SEPARATOR} />
                </>
              )}
              <DropdownMenu.RadioGroup value={custom ? CUSTOM : selected} onValueChange={onChoose}>
                <DropdownMenu.RadioItem value={OFF} className={CHECKED}>
                  <Indicator />
                  {t('autoRefresh.off')}
                </DropdownMenu.RadioItem>
                {PRESET_INTERVALS_MS.map((ms) => (
                  <DropdownMenu.RadioItem key={ms} value={String(ms)} className={CHECKED}>
                    <Indicator />
                    {text.interval(ms)}
                  </DropdownMenu.RadioItem>
                ))}
                <DropdownMenu.RadioItem
                  value={CUSTOM}
                  className={CHECKED}
                  // Picked again while already custom: still opens the dialog.
                  onSelect={() => {
                    customPicked.current = true
                  }}
                >
                  <Indicator />
                  {custom && intervalMs !== null
                    ? `${t('autoRefresh.custom')} (${text.interval(intervalMs)})`
                    : t('autoRefresh.custom')}
                </DropdownMenu.RadioItem>
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </span>
      <CustomIntervalDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        initialMs={intervalMs}
        onStart={control.start}
      />
    </>
  )
}
