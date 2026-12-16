/**
 * The SmartShell editor on Monaco (features/smartshell.md, "Layout" item 2), loaded only
 * through LazyShellEditor. It follows the contract in ./types.ts.
 */
import { useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { monaco } from './monaco'
import { completionLabel, completionReplaceLength, isHistoryKey, lastLine } from './editor-logic'
import { applyEditorTheme, codeFontFamily, codeFontSize, watchAppearance } from './editor-theme'
import type { ShellEditorHandle, ShellEditorProps } from './types'

/** `leading-relaxed`, as the other code editors. */
const LINE_HEIGHT = 1.625

let nextEditorId = 0

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.userAgent)

function fontOptions(): monaco.editor.IEditorOptions {
  const fontSize = codeFontSize()
  return {
    fontFamily: codeFontFamily(),
    fontSize,
    lineHeight: Math.round(fontSize * LINE_HEIGHT)
  }
}

export default function ShellEditor(props: ShellEditorProps): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  // The latest props, read by Monaco callbacks registered once.
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  // True while the editor applies a `value` prop, so it is not reported back as a change.
  const applyingValue = useRef(false)

  useEffect(() => {
    const element = container.current
    if (!element) return
    const editorKey = `mongroveShellEditor${nextEditorId++}`
    const model = monaco.editor.createModel(latest.current.value, 'javascript')
    model.updateOptions({ tabSize: 2, insertSpaces: true })
    applyEditorTheme()
    const editor = monaco.editor.create(element, {
      model,
      ariaLabel: latest.current.ariaLabel,
      fontLigatures: false,
      ...fontOptions(),
      minimap: { enabled: false },
      lineNumbers: 'on',
      automaticLayout: true,
      wordWrap: 'off',
      scrollBeyondLastLine: false,
      fixedOverflowWidgets: true,
      renderLineHighlight: 'line',
      padding: { top: 6, bottom: 6 },
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      suggest: { showWords: true, preview: false },
      tabCompletion: 'off',
      accessibilitySupport: 'auto'
    })
    editorRef.current = editor
    const disposables: monaco.IDisposable[] = [editor, model]

    // Only this editor's keybindings match when it has the focus (several editors may exist).
    editor.createContextKey(editorKey, true)
    const textFocus = `${editorKey} && editorTextFocus`
    const addKey = (
      id: string,
      keybinding: number,
      run: () => void,
      precondition: string = textFocus
    ): void => {
      disposables.push(
        editor.addAction({
          id: `mongrove.shell.${id}`,
          label: id,
          keybindings: [keybinding],
          precondition,
          run
        })
      )
    }
    const { KeyMod, KeyCode } = monaco
    const hasSelection = (): boolean => !(editor.getSelection()?.isEmpty() ?? true)
    addKey('runAll', KeyMod.CtrlCmd | KeyCode.Enter, () => latest.current.onRunAll())
    // Swallowed without a selection, rather than Monaco's "insert line above".
    addKey('runSelection', KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter, () => {
      if (hasSelection()) latest.current.onRunSelection()
    })
    addKey('runLine', KeyMod.Shift | KeyCode.Enter, () => latest.current.onRunLine())
    // Ctrl+R (and Cmd+R on macOS): also keeps the browser from reloading the page. Active in
    // the editor's widgets too (find), where the browser would reload as well.
    const historySearch = (): void => latest.current.onHistorySearch?.()
    const editorFocus = `${editorKey} && editorFocus`
    addKey('historySearch', KeyMod.CtrlCmd | KeyCode.KeyR, historySearch, editorFocus)
    if (IS_MAC)
      addKey('historySearchCtrl', KeyMod.WinCtrl | KeyCode.KeyR, historySearch, editorFocus)
    const historyKey = (direction: 'previous' | 'next', fallback: string) => (): void => {
      const line = editor.getPosition()?.lineNumber ?? 1
      const current = latest.current
      if (
        current.onHistoryKey &&
        isHistoryKey(direction, line, model.getLineCount(), hasSelection()) &&
        current.onHistoryKey(direction)
      ) {
        return
      }
      editor.trigger('keyboard', fallback, null)
    }
    const noWidget = `${textFocus} && !suggestWidgetVisible`
    addKey('historyPrevious', KeyCode.UpArrow, historyKey('previous', 'cursorUp'), noWidget)
    addKey('historyNext', KeyCode.DownArrow, historyKey('next', 'cursorDown'), noWidget)

    disposables.push(
      model.onDidChangeContent(() => {
        if (!applyingValue.current) latest.current.onChange(model.getValue())
      })
    )
    let selectionShown = false
    disposables.push(
      editor.onDidChangeCursorSelection(({ selection }) => {
        const shown = !selection.isEmpty()
        if (shown === selectionShown) return
        selectionShown = shown
        latest.current.onSelectionChange?.(shown)
      })
    )

    disposables.push(
      monaco.languages.registerCompletionItemProvider('javascript', {
        triggerCharacters: ['.'],
        provideCompletionItems: async (target, position, _context, token) => {
          const current = latest.current
          if (target !== model || !current.getCompletions) return undefined
          const before = model.getValueInRange({
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: position.lineNumber,
            endColumn: position.column
          })
          let completions
          try {
            completions = await current.getCompletions(before)
          } catch {
            return undefined
          }
          if (token.isCancellationRequested) return undefined
          const line = lastLine(before)
          const suggestions = completions.map(({ completion }, index) => {
            const length = completionReplaceLength(line, completion)
            return {
              label: completionLabel(line, completion, length),
              kind: monaco.languages.CompletionItemKind.Property,
              insertText: completion,
              filterText: completion,
              sortText: String(index).padStart(5, '0'),
              range: {
                startLineNumber: position.lineNumber,
                startColumn: position.column - length,
                endLineNumber: position.lineNumber,
                endColumn: position.column
              }
            }
          })
          // Incomplete when there are results: mongosh completes the whole expression, so each
          // typed character asks again (`db.` lists collections, `db.items.` their methods).
          // No results stay none while the word grows; '.' asks again as a trigger character.
          return { suggestions, incomplete: suggestions.length > 0 }
        }
      })
    )

    disposables.push({
      dispose: watchAppearance(() => {
        applyEditorTheme()
        editor.updateOptions(fontOptions())
        // A newly chosen font may have other metrics.
        monaco.editor.remeasureFonts()
      })
    })
    // Monaco measures the font when it is created: measure again once the bundled font loads.
    let active = true
    void document.fonts?.ready.then(() => {
      if (active) monaco.editor.remeasureFonts()
    })

    return () => {
      active = false
      editorRef.current = null
      for (const disposable of disposables.reverse()) disposable.dispose()
    }
  }, [])

  // Push only external changes of `value`, so typing never resets the model or the cursor.
  useEffect(() => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model || model.getValue() === props.value) return
    applyingValue.current = true
    try {
      editor.executeEdits('value', [{ range: model.getFullModelRange(), text: props.value }])
    } finally {
      applyingValue.current = false
    }
  }, [props.value])

  useEffect(() => {
    editorRef.current?.updateOptions({ ariaLabel: props.ariaLabel })
  }, [props.ariaLabel])

  useImperativeHandle(
    props.handleRef,
    (): ShellEditorHandle => ({
      focus: () => editorRef.current?.focus(),
      getSelectionText: () => {
        const editor = editorRef.current
        const selection = editor?.getSelection()
        return editor && selection ? (editor.getModel()?.getValueInRange(selection) ?? '') : ''
      },
      getCurrentLineText: () => {
        const editor = editorRef.current
        const line = editor?.getPosition()?.lineNumber
        return editor && line ? (editor.getModel()?.getLineContent(line) ?? '') : ''
      },
      getCursorLine: () => editorRef.current?.getPosition()?.lineNumber ?? 1,
      getLineCount: () => editorRef.current?.getModel()?.getLineCount() ?? 1,
      replaceText: (text) => {
        const editor = editorRef.current
        const model = editor?.getModel()
        if (!editor || !model) return
        editor.pushUndoStop()
        editor.executeEdits('replaceText', [{ range: model.getFullModelRange(), text }])
        editor.pushUndoStop()
        const end = model.getFullModelRange().getEndPosition()
        editor.setPosition(end)
        editor.revealPosition(end)
      }
    }),
    []
  )

  return <div ref={container} className="h-full min-h-0 w-full overflow-hidden" />
}
