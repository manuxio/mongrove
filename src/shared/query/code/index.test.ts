import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { createI18n } from '../../i18n/create-i18n'
import { buildFindShellCode } from '../shell-code'
import { buildFindCode, QUERY_CODE_LANGUAGES } from './index'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function line(language: (typeof QUERY_CODE_LANGUAGES)[number], filter: string, start: string) {
  const code = buildFindCode(language, target, { ...empty, filter }, comments)
  return code.split('\n').find((text) => text.trimStart().startsWith(start))
}

describe('buildFindCode', () => {
  it('delegates the shell to buildFindShellCode', () => {
    const query = { ...empty, filter: '{ a: 1 }', limit: 3 }
    expect(buildFindCode('shell', target, query, comments)).toBe(buildFindShellCode(target, query))
  })

  it.each(['node', 'python', 'php'] as const)(
    '%s: always uses the placeholder connection string',
    (language) => {
      const code = buildFindCode(language, target, empty, comments)
      expect(code).toContain('mongodb://localhost:27017')
      expect(code).toContain('Replace with your connection string.')
    }
  )

  it.each(['node', 'python', 'php'] as const)('%s: comments are kept on one line', (language) => {
    const code = buildFindCode(language, target, empty, {
      connectionString: 'Line one\nline two',
      invalidField: () => ''
    })
    expect(code).toContain('Line one line two')
  })

  it('converts DBRef and Symbol', () => {
    const filter = '{ r: DBRef("users", 5, "app"), s: Symbol("x") }'
    expect(line('node', filter, 'const filter')).toBe(
      "  const filter = { r: new DBRef('users', 5, 'app'), s: new BSONSymbol('x') }"
    )
    expect(line('python', filter, 'query')).toBe(
      'query = {"r": DBRef("users", 5, "app"), "s": "x"}'
    )
    expect(line('php', filter, '$filter')).toBe(
      "$filter = ['r' => ['$ref' => 'users', '$id' => 5, '$db' => 'app'], 's' => 'x'];"
    )
  })
})

describe('translated comments', () => {
  it.each([
    ['en', 'The sort has a syntax error: fix it in Mongrove to include it in this code.'],
    [
      'it',
      "L'ordinamento contiene un errore di sintassi: correggilo in Mongrove per includerlo in questo codice."
    ]
  ] as const)('%s', (language, expected) => {
    const i18n = createI18n(language)
    const code = buildFindCode(
      'python',
      target,
      { ...empty, sort: '{ a: ' },
      {
        connectionString: i18n.t('results:code.comment.connectionString'),
        invalidField: (field) => i18n.t('results:code.comment.invalidField', { field })
      }
    )
    expect(code).toContain(`# ${expected}`)
  })
})
