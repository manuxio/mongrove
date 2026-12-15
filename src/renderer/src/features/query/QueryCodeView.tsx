import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { buildFindCode, type CodeComments, type QueryCodeLanguage } from '@shared/query/code'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { SegmentedControl, type SegmentedOption } from '@renderer/components/ui/SegmentedControl'
import type { CodeLanguage } from '@renderer/lib/highlight/languages'
import { CopyIcon } from '../results/icons'
import { copyText } from '../results/value-display'
import { parseCountField, type QueryFields } from './state'

/** Language names are product names: they stay untranslated. */
const LANGUAGE_OPTIONS: readonly SegmentedOption<QueryCodeLanguage>[] = [
  { value: 'shell', label: 'MongoDB Shell' },
  { value: 'node', label: 'Node.js' },
  { value: 'python', label: 'Python' },
  { value: 'php', label: 'PHP' }
]

const HIGHLIGHT: Record<QueryCodeLanguage, CodeLanguage> = {
  shell: 'shell',
  node: 'javascript',
  python: 'python',
  php: 'php'
}

/** The chosen language, shared by every Query code tab for the session. */
const useQueryCodeLanguage = create<{
  language: QueryCodeLanguage
  setLanguage: (language: QueryCodeLanguage) => void
}>()((set) => ({
  language: 'shell',
  setLanguage: (language) => set({ language })
}))

interface QueryCodeViewProps {
  target: CollectionRef
  fields: QueryFields
}

/** The typed query as MongoDB Shell, Node.js, Python or PHP code, with Copy code (§4). */
export function QueryCodeView({ target, fields }: QueryCodeViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const language = useQueryCodeLanguage((state) => state.language)
  const setLanguage = useQueryCodeLanguage((state) => state.setLanguage)
  const languageName = LANGUAGE_OPTIONS.find((option) => option.value === language)?.label ?? ''

  const code = useMemo(() => {
    const query: QueryText = {
      filter: fields.filter,
      projection: fields.projection,
      sort: fields.sort,
      skip: parseCountField(fields.skip) ?? 0,
      limit: parseCountField(fields.limit) ?? 0
    }
    const comments: CodeComments = {
      connectionString: t('code.comment.connectionString'),
      invalidField: (field) => t('code.comment.invalidField', { field })
    }
    return buildFindCode(language, target, query, comments)
  }, [language, target, fields, t])

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <SegmentedControl
          value={language}
          onChange={setLanguage}
          options={LANGUAGE_OPTIONS}
          ariaLabel={t('code.language')}
          size="sm"
        />
        <Button size="sm" onClick={() => copyText(code)}>
          <CopyIcon />
          {t('code.copy')}
        </Button>
      </div>
      <CodeBlock
        label={t('code.label', { language: languageName })}
        language={HIGHLIGHT[language]}
        fill
      >
        {code}
      </CodeBlock>
    </div>
  )
}
