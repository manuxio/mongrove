import { useMemo, useState } from 'react'
import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import {
  emptySecretFlags,
  type ConnectionConfig,
  type ConnectionSecretsPatch,
  type SavedConnection,
  type SecretFlags,
  type SecretName
} from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import {
  Dialog,
  DIALOG_TAB,
  DIALOG_TAB_LIST,
  DialogBody,
  DialogFooter,
  DialogForm
} from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { hostKeyOf } from '@shared/types/ssh-host-keys'
import { requestHostKeyTrust } from './host-keys/host-key-prompt'
import { AdvancedTab } from './AdvancedTab'
import { AuthTab } from './AuthTab'
import {
  DIALOG_TABS,
  prepareForSave,
  tabOfField,
  validateConnection,
  type DialogTab,
  type FieldKey
} from './draft'
import { useErrorText } from './error-text'
import { GeneralTab } from './GeneralTab'
import { SshTab } from './SshTab'
import { useConnectionsStore } from './store'
import type { ConnectionTabProps } from './tab-props'
import { TestResult, type TestState } from './TestResult'
import { TlsTab } from './TlsTab'

export type ConnectionDialogTarget =
  | { mode: 'create'; config: ConnectionConfig; secrets?: ConnectionSecretsPatch }
  | { mode: 'edit'; connection: SavedConnection }

export interface ConnectionDialogProps {
  /** null = closed. */
  target: ConnectionDialogTarget | null
  onClose: () => void
  /** Called after a successful save; `connect` is true for "Save and connect". */
  onSaved?: (saved: SavedConnection, connect: boolean) => void
}

const TAB_COMPONENTS: Record<DialogTab, (props: ConnectionTabProps) => React.JSX.Element> = {
  general: GeneralTab,
  auth: AuthTab,
  tls: TlsTab,
  ssh: SshTab,
  advanced: AdvancedTab
}

/** Create / edit a connection (mockup 04): tabs, test, save, save and connect. */
export function ConnectionDialog({
  target,
  onClose,
  onSaved
}: ConnectionDialogProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const editing = target?.mode === 'edit' ? target.connection.config : null
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={editing ? t('dialog.editTitle') : t('dialog.newTitle')}
      description={editing?.name}
      size="lg"
      layout="custom"
    >
      {target && <ConnectionForm target={target} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  )
}

function initialState(target: ConnectionDialogTarget): {
  config: ConnectionConfig
  secrets: ConnectionSecretsPatch
  stored: SecretFlags
} {
  if (target.mode === 'edit') {
    return {
      config: structuredClone(target.connection.config),
      secrets: {},
      stored: target.connection.secrets
    }
  }
  return {
    config: structuredClone(target.config),
    secrets: { ...target.secrets },
    stored: emptySecretFlags()
  }
}

function ConnectionForm({
  target,
  onClose,
  onSaved
}: ConnectionDialogProps & { target: ConnectionDialogTarget }): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const upsertSaved = useConnectionsStore((state) => state.upsertSaved)
  const [initial] = useState(() => initialState(target))
  const [config, setConfig] = useState(initial.config)
  const [secrets, setSecrets] = useState<ConnectionSecretsPatch>(initial.secrets)
  const [tab, setTab] = useState<DialogTab>('general')
  const [showErrors, setShowErrors] = useState(false)
  const [test, setTest] = useState<TestState>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const prepared = useMemo(() => prepareForSave(config, secrets), [config, secrets])
  const allErrors = useMemo(() => validateConnection(prepared.config), [prepared])
  const errors = showErrors ? allErrors : {}
  const tabsWithErrors = new Set(Object.keys(errors).map((f) => tabOfField(f as FieldKey)))

  const onChange: ConnectionTabProps['onChange'] = (update) => {
    setConfig((c) => update(c))
    setTest({ status: 'idle' })
  }
  const onSecretChange = (name: SecretName, value: string | null | undefined): void => {
    setSecrets((s) => ({ ...s, [name]: value }))
    setTest({ status: 'idle' })
  }

  /** Shows the errors and the first tab that has one; true when valid. */
  const checkValid = (): boolean => {
    const fields = Object.keys(allErrors) as FieldKey[]
    if (fields.length === 0) return true
    setShowErrors(true)
    const firstTab = DIALOG_TABS.find((candidate) =>
      fields.some((field) => tabOfField(field) === candidate)
    )
    if (firstTab) setTab(firstTab)
    return false
  }

  const runTest = async (): Promise<void> => {
    if (!checkValid()) return
    setTest({ status: 'running' })
    try {
      let result = await window.api.connections.test(prepared)
      // Unknown or changed SSH host key (features/ssh-host-keys.md): ask, then test again.
      const hostKey = hostKeyOf(result.error)
      if (hostKey) {
        setTest({ status: 'done', result })
        if (!(await requestHostKeyTrust(hostKey, 'test'))) return
        setTest({ status: 'running' })
        result = await window.api.connections.test(prepared)
      }
      setTest({ status: 'done', result })
    } catch (error) {
      setTest({ status: 'failed', error })
    }
  }

  const save = async (connect: boolean): Promise<void> => {
    if (!checkValid()) return
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await window.api.connections.save(prepared)
      upsertSaved(saved)
      onClose()
      onSaved?.(saved, connect)
    } catch (error) {
      setSaveError(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  const tabProps: ConnectionTabProps = {
    config,
    onChange,
    errors,
    secrets,
    stored: initial.stored,
    onSecretChange
  }

  return (
    <DialogForm onSubmit={() => void save(false)}>
      <Tabs.Root
        value={tab}
        onValueChange={(value) => setTab(value as DialogTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Tabs.List aria-label={t('dialog.tabsLabel')} className={DIALOG_TAB_LIST}>
          {DIALOG_TABS.map((id) => (
            <Tabs.Trigger key={id} value={id} className={DIALOG_TAB}>
              {t(`tabs.${id}`)}
              {tabsWithErrors.has(id) && (
                <>
                  <span aria-hidden="true" className="ml-1.5 text-danger">
                    {t('dialog.errorMark')}
                  </span>
                  <span className="sr-only">{t('dialog.tabHasErrors')}</span>
                </>
              )}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <DialogBody fixedHeight>
          {DIALOG_TABS.map((id) => {
            const TabComponent = TAB_COMPONENTS[id]
            return (
              <Tabs.Content key={id} value={id} className="focus:outline-none">
                <TabComponent {...tabProps} />
              </Tabs.Content>
            )
          })}
        </DialogBody>
      </Tabs.Root>

      <DialogFooter
        start={
          <>
            <Button onClick={() => void runTest()} disabled={test.status === 'running' || saving}>
              {t('dialog.test')}
            </Button>
            <TestResult state={test} />
            {saveError && (
              <InlineStatus tone="danger" role="alert" className="basis-full">
                {saveError}
              </InlineStatus>
            )}
          </>
        }
      >
        <Button variant="subtle" onClick={onClose} disabled={saving}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('dialog.save')}
        </Button>
        <Button variant="primary" onClick={() => void save(true)} disabled={saving}>
          {t('dialog.saveAndConnect')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
