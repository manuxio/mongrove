import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { buildAggregateCode, type AggregateCodeComments } from '@shared/aggregation/code'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { NativeSelect } from '@renderer/components/ui/Select'
import { HIGHLIGHT, LANGUAGE_OPTIONS, useQueryCodeLanguage } from '../query/QueryCodeView'
import { CopyIcon } from '../results/icons'
import { copyText } from '../results/value-display'
import { enabledStages } from './state'
import type { AggregationController } from './use-aggregation-controller'

/**
 * Query code of the pipeline (enabled stages): MongoDB Shell syntax or a driver program, in
 * the languages of the query tab (the chosen language is shared with it).
 */
export function AggregationCodeView({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: ta } = useTranslation('aggregation')
  const language = useQueryCodeLanguage((state) => state.language)
  const setLanguage = useQueryCodeLanguage((state) => state.setLanguage)
  const languageName = LANGUAGE_OPTIONS.find((option) => option.value === language)?.label ?? ''
  const { stages } = controller.state
  const { target } = controller

  const code = useMemo(() => {
    const comments: AggregateCodeComments = {
      connectionString: t('code.comment.connectionString'),
      invalidStage: (number, operator) => ta('code.invalidStage', { number, operator })
    }
    return buildAggregateCode(language, target, enabledStages(stages), comments)
  }, [language, target, stages, t, ta])

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <NativeSelect
          value={language}
          onChange={setLanguage}
          options={LANGUAGE_OPTIONS}
          ariaLabel={t('code.language')}
          className="w-44"
        />
        <Button size="sm" onClick={() => copyText(code)}>
          <CopyIcon />
          {t('code.copy')}
        </Button>
      </div>
      <CodeBlock
        label={ta('code.label', { language: languageName })}
        language={HIGHLIGHT[language]}
        fill
      >
        {code}
      </CodeBlock>
    </div>
  )
}
