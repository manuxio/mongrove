import { useEffect, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import type { SavedScript } from '@shared/types/library'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { SaveIcon } from '../history/icons'
import { useLibraryStore } from '../library/library-store'
import { LoadScriptDialog } from './LoadScriptDialog'
import { SaveScriptDialog } from './SaveScriptDialog'
import { updateShellTab } from './store'
import type { ShellController } from './use-shell-controller'

/** How long "Saved" stays next to the menu after a quick Save. */
const SAVED_NOTICE_MS = 2500

/**
 * "Save script ▾" (features/smartshell.md, "Saved scripts"): Save (updates the script the
 * editor came from, or asks for a name), Save as… and Load… (asks first when the editor is
 * not empty).
 */
export function ShellScriptMenu({
  controller,
  connectionId,
  connection
}: {
  controller: ShellController
  connectionId: string
  connection: SavedConnection | undefined
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  const { state, tabId } = controller
  const current = useLibraryStore((s) =>
    state.scriptId === null ? null : (s.scripts.find((x) => x.id === state.scriptId) ?? null)
  )
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [replacing, setReplacing] = useState<SavedScript | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const empty = state.text.trim() === ''

  useEffect(() => {
    void useLibraryStore.getState().init()
  }, [])

  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => setNotice(null), SAVED_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  const linkScript = (script: SavedScript): void =>
    updateShellTab(tabId, (s) => ({ ...s, scriptId: script.id }))

  const quickSave = async (): Promise<void> => {
    if (!current) {
      setSaving(true)
      return
    }
    try {
      const saved = await window.api.library.saveScript({
        id: current.id,
        name: current.name,
        scope: current.scope,
        connectionId: current.connectionId,
        code: state.text
      })
      linkScript(saved)
      setNotice(t('scripts.saved', { name: saved.name }))
    } catch {
      setNotice(t('scripts.saveFailed'))
    }
  }

  const putInEditor = (script: SavedScript): void => {
    const editor = controller.editorRef.current
    if (editor) editor.replaceText(script.code)
    else controller.setText(script.code)
    linkScript(script)
    editor?.focus()
  }

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="ghost" title={t('scripts.menuTooltip')}>
            <SaveIcon className="size-3.5" />
            {t('scripts.menu')}
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
            <DropdownMenu.Item
              className={MENU_ITEM}
              disabled={empty}
              onSelect={() => void quickSave()}
            >
              {current ? t('scripts.saveNamed', { name: current.name }) : t('scripts.saveItem')}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={MENU_ITEM}
              disabled={empty}
              onSelect={() => setSaving(true)}
            >
              {t('scripts.saveAs')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={MENU_ITEM} onSelect={() => setLoading(true)}>
              {t('scripts.loadItem')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <span role="status" className="text-ui-sm text-fg-muted empty:hidden">
        {notice}
      </span>
      <SaveScriptDialog
        open={saving}
        onOpenChange={setSaving}
        connectionId={connectionId}
        connectionName={connection?.config.name ?? ''}
        code={state.text}
        current={current}
        onSaved={(saved) => {
          linkScript(saved)
          setNotice(t('scripts.saved', { name: saved.name }))
        }}
      />
      <LoadScriptDialog
        open={loading}
        onOpenChange={setLoading}
        connectionId={connectionId}
        onLoad={(script) => (empty ? putInEditor(script) : setReplacing(script))}
      />
      <ConfirmDialog
        open={replacing !== null}
        onOpenChange={(next) => {
          if (!next) setReplacing(null)
        }}
        title={t('scripts.replaceTitle')}
        message={t('scripts.replaceMessage', { name: replacing?.name ?? '' })}
        confirmLabel={t('scripts.replaceConfirm')}
        onConfirm={() => {
          if (replacing) putInEditor(replacing)
        }}
      />
    </>
  )
}
