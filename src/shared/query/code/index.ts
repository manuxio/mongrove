/**
 * Query Code (§4, `features/query-code-languages.md`): the typed find query as code in the
 * MongoDB Shell, Node.js, Python or PHP.
 */
import type { QueryText } from '../../types/query'
import { buildFindShellCode } from '../shell-code'
import type { CodeComments, CodeTarget } from './common'
import { buildFindNodeCode } from './node'
import { buildFindPhpCode } from './php'
import { buildFindPythonCode } from './python'

export type { CodeComments, CodeTarget } from './common'

export const QUERY_CODE_LANGUAGES = ['shell', 'node', 'python', 'php'] as const
export type QueryCodeLanguage = (typeof QUERY_CODE_LANGUAGES)[number]

/**
 * The code for `language`. `comments` (already translated) are used by the driver languages;
 * the shell keeps a field that does not parse as typed.
 */
export function buildFindCode(
  language: QueryCodeLanguage,
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  switch (language) {
    case 'shell':
      return buildFindShellCode(target, query)
    case 'node':
      return buildFindNodeCode(target, query, comments)
    case 'python':
      return buildFindPythonCode(target, query, comments)
    case 'php':
      return buildFindPhpCode(target, query, comments)
  }
}
