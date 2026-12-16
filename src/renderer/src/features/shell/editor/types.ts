/**
 * The contract of the SmartShell editor (features/smartshell.md, "Layout"): the tab talks to
 * the editor only through these props and the imperative handle, so the editor
 * implementation (Monaco, lazy-loaded) stays replaceable.
 */
import type { Ref } from 'react'

export interface ShellEditorHandle {
  focus(): void
  /** The selected text; '' when nothing is selected. */
  getSelectionText(): string
  /** The text of the line at the cursor. */
  getCurrentLineText(): string
  /** 1-based cursor line and the editor's line count (for ↑/↓ history recall). */
  getCursorLine(): number
  getLineCount(): number
  /** Replaces the whole text (undoable) and puts the cursor at the end. */
  replaceText(text: string): void
}

/** A completion item for the editor (from the shell runtime or from field sampling). */
export interface ShellEditorCompletion {
  /** The full text that replaces the current word/expression (mongosh style). */
  completion: string
}

export interface ShellEditorProps {
  value: string
  onChange(value: string): void
  /** Ctrl/Cmd+Enter. */
  onRunAll(): void
  /** Ctrl/Cmd+Shift+Enter when there is a selection. */
  onRunSelection(): void
  /** Shift+Enter. */
  onRunLine(): void
  /** True when the selection changes between empty and not empty. */
  onSelectionChange?(hasSelection: boolean): void
  /**
   * ↑ on the first line / ↓ on the last line (history recall). Return true when handled:
   * the editor then does not move the cursor.
   */
  onHistoryKey?(direction: 'previous' | 'next'): boolean
  /** Ctrl+R. */
  onHistorySearch?(): void
  /** Completions for the code up to the cursor (mongosh: the whole expression). */
  getCompletions?(codeBeforeCursor: string): Promise<ShellEditorCompletion[]>
  ariaLabel: string
  handleRef?: Ref<ShellEditorHandle>
}
