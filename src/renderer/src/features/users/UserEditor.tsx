import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserDetails, UserMechanism } from '@shared/types/users'
import { USER_MECHANISMS } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useSavedConnection } from '../connections/store'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { ChangePasswordDialog } from './ChangePasswordDialog'
import { CustomDataField, useCustomDataError } from './CustomDataField'
import { DropUserDialog, RevokeRolesDialog } from './UserConfirmDialogs'
import { MechanismsField } from './MechanismsField'
import { PrivilegeList, RestrictionList } from './PrivilegeList'
import { RoleChips } from './RoleChip'
import { RoleList } from './RoleList'
import { RolePicker } from './RolePicker'
import type { UsersTabContext } from './UsersTabView'
import { UsersError } from './UsersError'
import {
  addRole,
  diffRoles,
  formatCustomData,
  mechanismsSubset,
  parseCustomData,
  removeRole,
  roleKey,
  sameMechanisms
} from './users-model'

const MASKED_PASSWORD = '••••••••••••'

function Section({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-fg-muted">{title}</h3>
      {children}
    </section>
  )
}

function knownMechanisms(list: readonly string[]): UserMechanism[] {
  return USER_MECHANISMS.filter((m) => list.includes(m))
}

/**
 * Edits a user (mockup 05): password (its own dialog), mechanisms, granted roles (grant /
 * revoke), custom data; *Save changes* sends `updateUser`, `grantRolesToUser` and
 * `revokeRolesFromUser` (revokes ask for confirmation first). Read-only while locked.
 */
export function UserEditor({
  context,
  details,
  onSaved,
  onDropped
}: {
  context: UsersTabContext
  details: UserDetails
  onSaved: () => void
  onDropped: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const customDataError = useCustomDataError()
  const { tab, editable, lockedReason, databases, customRoles } = context
  const connection = useSavedConnection(tab.connectionId)
  const typedConfirmation = connection?.config.appearance.typedConfirmation ?? false
  const ref = { connectionId: tab.connectionId, database: details.db, user: details.user }

  const initialCustomData = useMemo(() => formatCustomData(details.customData), [details])
  const currentMechanisms = knownMechanisms(details.mechanisms)
  const [mechanisms, setMechanisms] = useState<UserMechanism[]>(currentMechanisms)
  const [roles, setRoles] = useState(details.roles)
  const [customData, setCustomData] = useState(initialCustomData)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [confirmingRevoke, setConfirmingRevoke] = useState(false)
  const [dropping, setDropping] = useState(false)

  const parsed = useMemo(() => parseCustomData(customData, true), [customData])
  const { grant, revoke } = diffRoles(details.roles, roles)
  const added = useMemo(() => new Set(grant.map(roleKey)), [grant])
  const scram = details.mechanisms.length > 0
  const mechanismsChanged = scram && !sameMechanisms(currentMechanisms, mechanisms)
  // Adding a mechanism needs a new password: only the password dialog can do it.
  const needsPassword = mechanismsChanged && !mechanismsSubset(currentMechanisms, mechanisms)
  const customDataChanged = customData !== initialCustomData
  const dirty = mechanismsChanged || customDataChanged || grant.length > 0 || revoke.length > 0
  const canSave = editable && dirty && !busy && parsed.ok && !needsPassword

  const discard = (): void => {
    setMechanisms(currentMechanisms)
    setRoles(details.roles)
    setCustomData(initialCustomData)
    setError(null)
  }

  /** Sends the changes; revokes go last (they need the confirmation already given). */
  const save = async (confirmName?: string): Promise<void> => {
    if (!parsed.ok) return
    setBusy(true)
    setError(null)
    try {
      if (mechanismsChanged || customDataChanged) {
        await window.api.users.update({
          ...ref,
          ...(mechanismsChanged ? { mechanisms } : {}),
          ...(customDataChanged && parsed.value !== undefined ? { customData: parsed.value } : {})
        })
      }
      if (grant.length > 0) await window.api.users.grantRoles({ ...ref, roles: grant })
      if (revoke.length > 0) {
        await window.api.users.revokeRoles({
          ...ref,
          roles: revoke,
          ...(confirmName === undefined ? {} : { confirmName })
        })
      }
      onSaved()
    } catch (err) {
      // Part of the changes may have been applied: Refresh shows the user as it is now.
      setError(toErrorInfo(err))
    } finally {
      setBusy(false)
    }
  }

  const requestSave = (): void => {
    if (!canSave) return
    if (revoke.length > 0) setConfirmingRevoke(true)
    else void save()
  }

  return (
    <div className="flex flex-col gap-5 p-4">
      {lockedReason && <InlineStatus tone="neutral">{lockedReason}</InlineStatus>}

      {scram && (
        <Section title={t('detail.password')}>
          <div className="flex gap-2">
            <Input
              aria-label={t('detail.password')}
              value={MASKED_PASSWORD}
              readOnly
              disabled
              className="flex-1"
            />
            <Button onClick={() => setChangingPassword(true)} disabled={!editable}>
              {t('detail.changePassword')}
            </Button>
          </div>
        </Section>
      )}

      {scram && (
        <MechanismsField
          value={mechanisms}
          onChange={setMechanisms}
          disabled={!editable}
          hint={needsPassword ? t('detail.mechanismNeedsPassword') : undefined}
        />
      )}

      <Section title={t('detail.grantedRoles')}>
        <RoleList
          roles={roles}
          added={added}
          onRemove={editable ? (role) => setRoles((r) => removeRole(r, role)) : undefined}
        />
        {editable && (
          <RolePicker
            databases={databases}
            customRoles={customRoles}
            defaultDatabase={details.db}
            actionLabel={t('picker.grant')}
            onAdd={(role) => setRoles((r) => addRole(r, role))}
          />
        )}
      </Section>

      <CustomDataField
        value={customData}
        onChange={setCustomData}
        error={customDataError(parsed)}
        disabled={!editable}
      />

      <Section title={t('detail.inheritedRoles')}>
        <RoleChips roles={details.inheritedRoles} />
      </Section>

      <details className="flex flex-col gap-2">
        <summary className="cursor-pointer text-fg-muted">
          {t('detail.inheritedPrivileges', { count: details.inheritedPrivileges.length })}
        </summary>
        <div className="mt-2">
          <PrivilegeList privileges={details.inheritedPrivileges} />
        </div>
      </details>

      <Section title={t('detail.restrictions')}>
        <RestrictionList restrictions={details.authenticationRestrictions} />
      </Section>

      {error && <UsersError error={error} />}

      {editable && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button variant="danger-ghost" onClick={() => setDropping(true)} disabled={busy}>
            {t('detail.drop')}
          </Button>
          <span className="flex-1" />
          <Button variant="subtle" onClick={discard} disabled={!dirty || busy}>
            {t('detail.discard')}
          </Button>
          <Button variant="primary" onClick={requestSave} disabled={!canSave}>
            {t('detail.save')}
          </Button>
        </div>
      )}

      <ChangePasswordDialog
        open={changingPassword}
        onOpenChange={setChangingPassword}
        target={ref}
        mechanisms={mechanisms}
        onChanged={onSaved}
      />
      <RevokeRolesDialog
        open={confirmingRevoke}
        onOpenChange={setConfirmingRevoke}
        user={details.user}
        roles={revoke}
        typedConfirmation={typedConfirmation}
        onConfirm={(confirmName) => save(confirmName)}
      />
      <DropUserDialog
        open={dropping}
        onOpenChange={setDropping}
        target={ref}
        typedConfirmation={typedConfirmation}
        onDropped={onDropped}
      />
    </div>
  )
}
