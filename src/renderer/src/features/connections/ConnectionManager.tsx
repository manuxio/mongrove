import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { newConnectionConfig } from '@shared/connections/defaults'
import type {
  ConnectionConfig,
  ConnectionSecretsPatch,
  SavedConnection
} from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Dialog, DialogBody } from '@renderer/components/ui/Dialog'
import { DatabaseIcon } from '@renderer/components/ui/icons'
import { ErrorBoundary } from '@renderer/components/ui/ErrorBoundary'
import { isDraftDirty, useAppearanceDraft } from './appearance-draft'
import { ConnectionActions } from './ConnectionActions'
import { ConnectionDetails } from './ConnectionDetails'
import { ConnectionDialog, type ConnectionDialogTarget } from './ConnectionDialog'
import { ConnectionList } from './ConnectionList'
import { useErrorText } from './error-text'
import { PasteUriDialog } from './PasteUriDialog'
import { SafetyAppearance } from './SafetyAppearance'
import { useConnectionsStore, useSavedConnection } from './store'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'

/**
 * Connection manager (mockup 12). Mounted once by the layout; visible while
 * `useConnectionsStore().managerOpen` is true.
 */
export function ConnectionManager(): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const open = useConnectionsStore((state) => state.managerOpen)
  const closeManager = useConnectionsStore((state) => state.closeManager)
  const openManager = useConnectionsStore((state) => state.openManager)
  const init = useConnectionsStore((state) => state.init)
  const saved = useConnectionsStore((state) => state.saved)

  const [search, setSearch] = useState('')
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [dialogTarget, setDialogTarget] = useState<ConnectionDialogTarget | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [connectingId, setConnectingId] = useState<string | null>(null)
  const [connectError, setConnectError] = useState<{ id: string; text: string } | null>(null)
  // Action waiting for Save / Discard / Cancel because the panel has unsaved changes.
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)

  useEffect(() => {
    void init()
  }, [init])

  // Keep a valid selection: the chosen connection, else the first one.
  const selectedId =
    chosenId && saved.some((c) => c.config.id === chosenId)
      ? chosenId
      : (saved[0]?.config.id ?? null)
  const selected = useSavedConnection(selectedId)

  /** Runs `action` now, or after Save / Discard when the panel has unsaved changes. */
  const guard = (action: () => void): void => {
    if (isDraftDirty(useAppearanceDraft.getState())) setPendingAction(() => action)
    else action()
  }

  const runPending = (): void => {
    const action = pendingAction
    setPendingAction(null)
    action?.()
  }

  // Ctrl/Cmd+S saves the Safety and appearance draft while the manager is open (it is
  // modal, so the focus is in it, or on the page body after a nested dialog closed).
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's') {
        return
      }
      event.preventDefault()
      if (isDraftDirty(useAppearanceDraft.getState())) void useAppearanceDraft.getState().save()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  const openEdit = (id: string): void => {
    const connection = useConnectionsStore.getState().saved.find((c) => c.config.id === id)
    if (connection) setDialogTarget({ mode: 'edit', connection })
  }

  const connect = async (id: string): Promise<void> => {
    setConnectingId(id)
    setConnectError(null)
    const store = useConnectionsStore.getState()
    await store.connect(id)
    setConnectingId(null)
    const status = useConnectionsStore.getState().statuses[id]
    if (status?.state === 'error') {
      setChosenId(id)
      setConnectError({ id, text: errorText(status.error) })
      openManager()
    } else {
      closeManager()
    }
  }

  const openCreate = (config: ConnectionConfig, secrets?: ConnectionSecretsPatch): void =>
    setDialogTarget({ mode: 'create', config, secrets })

  const onSaved = (connection: SavedConnection, andConnect: boolean): void => {
    setChosenId(connection.config.id)
    if (andConnect) void connect(connection.config.id)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? openManager() : guard(closeManager))}
        title={t('manager.title')}
        closeLabel={t('manager.close')}
        size="full"
        layout="custom"
        headerActions={
          <>
            <Button onClick={() => guard(() => setPasteOpen(true))}>{t('manager.pasteUri')}</Button>
            <Button
              variant="primary"
              onClick={() =>
                guard(() => openCreate(newConnectionConfig(crypto.randomUUID(), new Date())))
              }
            >
              {t('manager.newConnection')}
            </Button>
          </>
        }
      >
        <DialogBody flush>
          <div className="flex w-[22rem] max-w-[40%] shrink-0 flex-col border-r border-border">
            <ConnectionList
              search={search}
              onSearchChange={setSearch}
              selectedId={selectedId}
              onSelect={(id) => {
                if (id !== selectedId) guard(() => setChosenId(id))
              }}
              onConnect={(id) => guard(() => void connect(id))}
            />
            <p className="border-t border-border px-4 py-3 text-ui-sm break-words text-fg-muted">
              {t('manager.hint')}
            </p>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <ErrorBoundary resetKey={selectedId}>
              {selected ? (
                <>
                  <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
                    <div className="flex flex-col gap-5">
                      <ConnectionDetails connection={selected} />
                      <SafetyAppearance key={selected.config.id} connection={selected} />
                    </div>
                  </div>
                  <ConnectionActions
                    connection={selected}
                    connecting={connectingId === selected.config.id}
                    error={connectError?.id === selected.config.id ? connectError.text : null}
                    guard={guard}
                    onConnect={() => guard(() => void connect(selected.config.id))}
                    onEdit={() => guard(() => openEdit(selected.config.id))}
                    onDuplicated={(copy) => setChosenId(copy.config.id)}
                    onDeleted={() => setChosenId(null)}
                  />
                </>
              ) : (
                <EmptyState
                  icon={<DatabaseIcon />}
                  title={t('manager.emptyTitle')}
                  message={t('manager.emptyMessage')}
                >
                  <Button
                    variant="primary"
                    onClick={() => openCreate(newConnectionConfig(crypto.randomUUID(), new Date()))}
                  >
                    {t('manager.newConnection')}
                  </Button>
                </EmptyState>
              )}
            </ErrorBoundary>
          </div>
        </DialogBody>
      </Dialog>

      <UnsavedChangesDialog
        open={pendingAction !== null}
        name={selected?.config.name ?? ''}
        onSave={async () => {
          const ok = await useAppearanceDraft.getState().save()
          if (ok) runPending()
          else setPendingAction(null)
          return ok
        }}
        onDiscard={() => {
          useAppearanceDraft.getState().discard()
          runPending()
        }}
        onCancel={() => setPendingAction(null)}
      />
      <ConnectionDialog
        target={dialogTarget}
        onClose={() => setDialogTarget(null)}
        onSaved={onSaved}
      />
      <PasteUriDialog
        open={pasteOpen}
        onOpenChange={setPasteOpen}
        onParsed={(config, secrets) => openCreate(config, secrets)}
      />
    </>
  )
}
