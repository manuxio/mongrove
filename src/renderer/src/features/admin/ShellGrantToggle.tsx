import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch as RadixSwitch } from 'radix-ui'
import type { AssignmentSubject } from '@shared/types/auth'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { shellSavingKey } from './shell-grant'
import { useAdminStore } from './store'

/**
 * The SmartShell grant of a user or a group (features/smartshell.md, rule 6). Granting asks
 * to confirm the warning first; revoking applies at once (the server closes the user's
 * shells).
 */
export function ShellGrantToggle({
  subject,
  name,
  checked,
  disabled = false,
  describedBy
}: {
  subject: AssignmentSubject
  /** Display name of the user or group (for the label and the confirmation). */
  name: string
  /** The subject's own grant. */
  checked: boolean
  disabled?: boolean
  describedBy?: string
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const setShellGrant = useAdminStore((state) => state.setShellGrant)
  const saving = useAdminStore((state) => state.saving[shellSavingKey(subject)] === true)
  const [confirming, setConfirming] = useState(false)
  const label =
    subject.kind === 'user' ? t('shell.toggleUser', { name }) : t('shell.toggleGroup', { name })

  return (
    <>
      <RadixSwitch.Root
        checked={checked}
        disabled={disabled || saving}
        aria-label={label}
        aria-describedby={describedBy}
        onCheckedChange={(next) => {
          if (next) setConfirming(true)
          else void setShellGrant(subject, false)
        }}
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong bg-surface-muted transition-colors disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent"
      >
        <RadixSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-fg-muted transition-transform data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-accent-fg" />
      </RadixSwitch.Root>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('shell.grantTitle', { name })}
        message={
          subject.kind === 'user' ? t('shell.grantUserMessage') : t('shell.grantGroupMessage')
        }
        confirmLabel={t('shell.grantConfirm')}
        danger
        onConfirm={async () => {
          await setShellGrant(subject, true)
          setConfirming(false)
        }}
      />
    </>
  )
}
