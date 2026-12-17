import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { Select } from '@renderer/components/ui/Select'
import { isValidInterval } from './scheduler'

type Unit = 'seconds' | 'minutes'
const UNIT_MS: Record<Unit, number> = { seconds: 1000, minutes: 60_000 }

/** The interval typed in the dialog, in ms, or null when it is not a whole number in range. */
export function customIntervalMs(value: string, unit: Unit): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const ms = Number(trimmed) * UNIT_MS[unit]
  return isValidInterval(ms) ? ms : null
}

interface CustomIntervalDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The interval in use, to start from. */
  initialMs: number | null
  onStart: (intervalMs: number) => void
}

/** Auto-refresh › Custom…: seconds or minutes, from 5 seconds to 24 hours. */
export function CustomIntervalDialog(props: CustomIntervalDialogProps): React.JSX.Element {
  const { t } = useTranslation('results')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('autoRefresh.customDialog.title')}
      size="sm"
      layout="custom"
    >
      {props.open && <CustomIntervalForm {...props} />}
    </Dialog>
  )
}

function CustomIntervalForm({
  onOpenChange,
  initialMs,
  onStart
}: CustomIntervalDialogProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const startsInMinutes = initialMs !== null && initialMs % 60_000 === 0
  const [unit, setUnit] = useState<Unit>(startsInMinutes ? 'minutes' : 'seconds')
  const [value, setValue] = useState(() =>
    initialMs === null ? '' : String(initialMs / UNIT_MS[startsInMinutes ? 'minutes' : 'seconds'])
  )
  const [touched, setTouched] = useState(false)
  const ms = customIntervalMs(value, unit)
  const error = touched && ms === null ? t('autoRefresh.customDialog.invalid') : undefined

  return (
    <DialogForm
      onSubmit={() => {
        setTouched(true)
        if (ms === null) return
        onStart(ms)
        onOpenChange(false)
      }}
    >
      <DialogBody>
        <div className="flex items-start gap-2">
          <Field
            label={t('autoRefresh.customDialog.every')}
            hint={t('autoRefresh.customDialog.hint')}
            error={error}
            className="flex-1"
          >
            {(ids) => (
              <Input
                id={ids.id}
                aria-describedby={ids.describedBy}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={value}
                invalid={!!error}
                onChange={(event) => {
                  setValue(event.target.value)
                  setTouched(true)
                }}
                autoFocus
                mono
              />
            )}
          </Field>
          <Select<Unit>
            label={t('autoRefresh.customDialog.unit')}
            className="w-36"
            value={unit}
            onChange={setUnit}
            options={[
              { value: 'seconds', label: t('autoRefresh.customDialog.seconds') },
              { value: 'minutes', label: t('autoRefresh.customDialog.minutes') }
            ]}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)}>
          {t('autoRefresh.customDialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={touched && ms === null}>
          {t('autoRefresh.customDialog.start')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
