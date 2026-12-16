/**
 * Monaco, bundled with only what the SmartShell editor uses (features/smartshell.md,
 * "Implementation notes → Monaco"). Reached only through the lazy ShellEditor chunk: never
 * import it from a module that tests or other tabs load.
 *
 * - The core editor API, the JavaScript Monarch tokenizer and a few editor features. No
 *   TypeScript language service: completions come from the shell runtime, and JavaScript
 *   diagnostics would flag valid mongosh code (top-level await, `use db`, `show dbs`).
 * - The editor worker (word-based suggestions, Unicode highlighting) is a bundled file
 *   started with a Vite `?worker` import: same origin as the page, so `worker-src 'self'`.
 */
import * as monaco from 'monaco-editor/editor/editor.api'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import 'monaco-editor/features/bracketMatching/register'
import 'monaco-editor/features/clipboard/register'
import 'monaco-editor/features/codicon/register'
import 'monaco-editor/features/comment/register'
import 'monaco-editor/features/contextmenu/register'
import 'monaco-editor/features/cursorUndo/register'
import 'monaco-editor/features/find/register'
import 'monaco-editor/features/indentation/register'
import 'monaco-editor/features/linesOperations/register'
import 'monaco-editor/features/multicursor/register'
import 'monaco-editor/features/smartSelect/register'
import 'monaco-editor/features/snippet/register'
import 'monaco-editor/features/suggest/register'
// The suggestion widget itself: features/suggest registers only its inline variant.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController'
import 'monaco-editor/features/unicodeHighlighter/register'
import 'monaco-editor/features/wordHighlighter/register'
import 'monaco-editor/features/wordOperations/register'
import 'monaco-editor/languages/definitions/javascript/register'

self.MonacoEnvironment = {
  getWorker: () => new EditorWorker({ name: 'monaco-editor-worker' })
}

export { monaco }
