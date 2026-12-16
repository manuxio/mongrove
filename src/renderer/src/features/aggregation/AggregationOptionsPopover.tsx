import { Popover } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { changedAggregationOptions } from '@shared/aggregation/options'
import { DEFAULT_AGGREGATION_OPTIONS, type AggregationOptionsText } from '@shared/types/aggregation'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { Field } from '@renderer/components/ui/Field'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { Input } from '@renderer/components/ui/Input'
import { Switch } from '@renderer/components/ui/Switch'
import { useParseErrorText } from '../query/ShellField'
import type { AggregationController } from './use-aggregation-controller'

type TextOption = 'collation' | 'hint' | 'let'

/** Option names are the aggregate command's own: not translated. */
const NAME = {
  allowDiskUse: 'allowDiskUse',
  collation: 'collation',
  hint: 'hint',
  let: 'let',
  bypassDocumentValidation: 'bypassDocumentValidation'
} as const

/**
 * Options of the aggregate command (`features/aggregation-editor.md`): allowDiskUse,
 * collation, hint, let and — for $out / $merge runs — bypassDocumentValidation. Timeout and
 * read preference stay in the toolbar. The button shows how many options differ from the
 * defaults.
 */
export function AggregationOptionsPopover({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const errorText = useParseErrorText()
  const { state, update, validation, writes } = controller
  const options = state.options
  const changed = changedAggregationOptions(options)

  const set = (patch: Partial<AggregationOptionsText>): void =>
    update((s) => ({ ...s, options: { ...s.options, ...patch } }))
  const error = (field: TextOption): string | undefined => {
    const result = validation.options[field]
    return result.ok ? undefined : (errorText(result) ?? undefined)
  }

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          title={t('options.tooltip')}
          aria-invalid={!validation.optionsValid || undefined}
          className={validation.optionsValid ? undefined : 'text-danger'}
        >
          {t('options.button')}
          {changed > 0 && (
            <Badge tone={validation.optionsValid ? 'accent' : 'danger'}>
              {t('options.changed', { count: changed })}
            </Badge>
          )}
          <ChevronDownIcon className="size-3.5" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 flex max-h-[80vh] w-[26rem] flex-col gap-3 overflow-auto rounded-panel border border-border bg-popover p-3 text-fg shadow-lg"
        >
          <p className="font-semibold">{t('options.title')}</p>
          <Switch
            checked={options.allowDiskUse}
            onCheckedChange={(allowDiskUse) => set({ allowDiskUse })}
            label={NAME.allowDiskUse}
            description={t('options.allowDiskUseHint')}
          />
          <Field
            label={NAME.collation}
            hint={t('options.collationHint')}
            error={error('collation')}
          >
            {(ids) => (
              <CodeEditor
                id={ids.id}
                aria-describedby={ids.describedBy}
                value={options.collation}
                onChange={(collation) => set({ collation })}
                language="shell"
                invalid={error('collation') !== undefined}
                placeholder={t('options.collationPlaceholder')}
                softWrap
                className="h-16"
              />
            )}
          </Field>
          <Field label={NAME.hint} hint={t('options.hintHint')} error={error('hint')}>
            {(ids) => (
              <Input
                id={ids.id}
                aria-describedby={ids.describedBy}
                value={options.hint}
                onChange={(event) => set({ hint: event.target.value })}
                invalid={error('hint') !== undefined}
                placeholder={t('options.hintPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                mono
              />
            )}
          </Field>
          <Field label={NAME.let} hint={t('options.letHint')} error={error('let')}>
            {(ids) => (
              <CodeEditor
                id={ids.id}
                aria-describedby={ids.describedBy}
                value={options.let}
                onChange={(value) => set({ let: value })}
                language="shell"
                invalid={error('let') !== undefined}
                placeholder={t('options.letPlaceholder')}
                softWrap
                className="h-16"
              />
            )}
          </Field>
          <Switch
            checked={options.bypassDocumentValidation}
            onCheckedChange={(bypassDocumentValidation) => set({ bypassDocumentValidation })}
            label={NAME.bypassDocumentValidation}
            description={writes ? t('options.bypassHint') : t('options.bypassOnlyWrites')}
          />
          <p className="text-ui-sm text-fg-muted">{t('options.toolbarNote')}</p>
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              disabled={changed === 0}
              onClick={() => update((s) => ({ ...s, options: { ...DEFAULT_AGGREGATION_OPTIONS } }))}
            >
              {t('options.reset')}
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
