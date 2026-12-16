import { useEffect, useState, type ReactNode } from 'react'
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
import { useCanManageConnections } from '../access/hooks'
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
import { randomId } from '@renderer/lib/random-id'
import type { ImportFormatHint } from '@shared/types/connection-transfer'
import { ExportDialog } from './transfer/ExportDialog'
import { ImportDialog } from './transfer/ImportDialog'
import { MissingSecretsDialog } from './transfer/MissingSecretsDialog'
import { hasMissingSecrets } from './transfer/missing-secrets'

/** The pieces of the connection manager, laid out by its container. */
export interface ConnectionManagerParts {
  /** Paste URI and New connection (null when the user cannot manage connections). */
  headerActions: ReactNode
  /** List and detail pane, inside a flush DialogBody. */
  body: ReactNode
  /** Nested dialogs (edit, paste URI, unsaved changes): render them once, anywhere. */
  dialogs: ReactNode
  /** Runs `action` now, or after Save / Discard when the panel has unsaved changes. */
  guard: (action: () => void) => void
}

export interface ConnectionManagerPanelProps {
  /** Visible: enables the Ctrl/Cmd+S shortcut. */
  active: boolean
  /** A connection opened from the panel. */
  onConnected: () => void
  /** Opening a connection failed (its error is shown in the panel). */
  onConnectFailed?: () => void
  children: (parts: ConnectionManagerParts) => ReactNode
}

/**
 * Connection manager (mockup 12): used by the Connections dialog and by the Administration
 * page (server mode). Users who cannot manage connections (server mode, not admins) only
 * see their assigned connections, with their access level, and can connect and disconnect.
 */
export function ConnectionManagerPanel({
  active,
  onConnected,
  onConnectFailed,
  children
}: ConnectionManagerPanelProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { t: tt } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  const canManage = useCanManageConnections()
  const init = useConnectionsStore((state) => state.init)
  const saved = useConnectionsStore((state) => state.saved)

  const [search, setSearch] = useState('')
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [dialogTarget, setDialogTarget] = useState<ConnectionDialogTarget | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [importFormat, setImportFormat] = useState<ImportFormatHint | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [secretsFor, setSecretsFor] = useState<SavedConnection | null>(null)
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
    if (!active || !canManage) return
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's') {
        return
      }
      event.preventDefault()
      if (isDraftDirty(useAppearanceDraft.getState())) void useAppearanceDraft.getState().save()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, canManage])

  const openEdit = (id: string): void => {
    const connection = useConnectionsStore.getState().saved.find((c) => c.config.id === id)
    if (connection) setDialogTarget({ mode: 'edit', connection })
  }

  /** Asks first for the secrets an imported connection lacks (managers only). */
  const requestConnect = (id: string): void => {
    const connection = useConnectionsStore.getState().saved.find((c) => c.config.id === id)
    if (canManage && connection && hasMissingSecrets(connection)) setSecretsFor(connection)
    else void connect(id)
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
      onConnectFailed?.()
    } else {
      onConnected()
    }
  }

  const openCreate = (config: ConnectionConfig, secrets?: ConnectionSecretsPatch): void =>
    setDialogTarget({ mode: 'create', config, secrets })

  const onSaved = (connection: SavedConnection, andConnect: boolean): void => {
    setChosenId(connection.config.id)
    if (andConnect) requestConnect(connection.config.id)
  }

  const newConnection = (): void =>
    guard(() => openCreate(newConnectionConfig(randomId(), new Date())))

  const headerActions = canManage ? (
    <>
      <Button onClick={() => guard(() => setImportFormat('studio3t'))}>
        {tt('header.importStudio3t')}
      </Button>
      <Button onClick={() => guard(() => setImportFormat('auto'))}>{tt('header.import')}</Button>
      <Button onClick={() => guard(() => setExportOpen(true))} disabled={saved.length === 0}>
        {tt('header.export')}
      </Button>
      <Button onClick={() => guard(() => setPasteOpen(true))}>{t('manager.pasteUri')}</Button>
      <Button variant="primary" onClick={newConnection}>
        {t('manager.newConnection')}
      </Button>
    </>
  ) : null

  const body = (
    <DialogBody flush>
      <div className="flex w-[22rem] max-w-[40%] shrink-0 flex-col border-r border-border">
        <ConnectionList
          search={search}
          onSearchChange={setSearch}
          selectedId={selectedId}
          onSelect={(id) => {
            if (id !== selectedId) guard(() => setChosenId(id))
          }}
          onConnect={(id) => guard(() => requestConnect(id))}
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
                  {canManage && <SafetyAppearance key={selected.config.id} connection={selected} />}
                </div>
              </div>
              <ConnectionActions
                connection={selected}
                canManage={canManage}
                connecting={connectingId === selected.config.id}
                error={connectError?.id === selected.config.id ? connectError.text : null}
                guard={guard}
                onConnect={() => guard(() => requestConnect(selected.config.id))}
                onEdit={() => guard(() => openEdit(selected.config.id))}
                onDuplicated={(copy) => setChosenId(copy.config.id)}
                onDeleted={() => setChosenId(null)}
              />
            </>
          ) : canManage ? (
            <EmptyState
              icon={<DatabaseIcon />}
              title={t('manager.emptyTitle')}
              message={t('manager.emptyMessage')}
            >
              <Button variant="primary" onClick={newConnection}>
                {t('manager.newConnection')}
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<DatabaseIcon />}
              title={t('manager.noneAssignedTitle')}
              message={t('manager.noneAssignedMessage')}
            />
          )}
        </ErrorBoundary>
      </div>
    </DialogBody>
  )

  const dialogs = (
    <>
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
      {canManage && (
        <>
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
          <ImportDialog
            format={importFormat}
            onClose={() => setImportFormat(null)}
            onImported={(ids) => {
              if (ids[0]) setChosenId(ids[0])
            }}
          />
          <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
          <MissingSecretsDialog
            connection={secretsFor}
            onCancel={() => setSecretsFor(null)}
            onConnect={(id) => {
              setSecretsFor(null)
              void connect(id)
            }}
          />
        </>
      )}
    </>
  )

  return <>{children({ headerActions, body, dialogs, guard })}</>
}

/**
 * The Connections dialog. Mounted once by the layout; visible while
 * `useConnectionsStore().managerOpen` is true.
 */
export function ConnectionManager(): React.JSX.Element {
  const { t } = useTranslation('connections')
  const open = useConnectionsStore((state) => state.managerOpen)
  const closeManager = useConnectionsStore((state) => state.closeManager)
  const openManager = useConnectionsStore((state) => state.openManager)

  return (
    <ConnectionManagerPanel active={open} onConnected={closeManager} onConnectFailed={openManager}>
      {({ headerActions, body, dialogs, guard }) => (
        <>
          <Dialog
            open={open}
            onOpenChange={(next) => (next ? openManager() : guard(closeManager))}
            title={t('manager.title')}
            closeLabel={t('manager.close')}
            size="full"
            layout="custom"
            headerActions={headerActions}
          >
            {body}
          </Dialog>
          {dialogs}
        </>
      )}
    </ConnectionManagerPanel>
  )
}
