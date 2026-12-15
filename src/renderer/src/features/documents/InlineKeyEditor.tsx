import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cx } from '@renderer/components/ui/cx'
import { Input } from '@renderer/components/ui/Input'
import { InlineError } from './editor/InlineError'
import {
  CONTAIN_EVENTS,
  VALUE_FIELD_ATTRIBUTE,
  navigationOf,
  useFocusOnOpen,
  useOutsidePointerDown,
  type EndHow
} from './inline-edit'

interface InlineKeyEditorProps {
  /** The current key. */
  initial: string
  /** Translated problem of a candidate key (empty, duplicate), or null when valid. */
  validate: (key: string) => string | null
  /** A changed, valid key was confirmed (Enter, a click outside, or a move). */
  onConfirm: (key: string, how: EndHow) => void
  /** Escape, a click outside with an invalid or unchanged key, or a move with an unchanged key. */
  onCancel: (how: EndHow) => void
  className?: string
}

/**
 * A field name renamed in place in the tree or table view. Enter confirms (only a valid
 * key), Escape cancels; a click outside confirms a valid change and drops an invalid one.
 * Tab, Shift+Tab, ↓ and ↑ apply a valid key and move to another edit (see `EndHow`).
 */
export function InlineKeyEditor({
  initial,
  validate,
  onConfirm,
  onCancel,
  className
}: InlineKeyEditorProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const scope = useRef<HTMLDivElement>(null)
  const errorId = useId()
  const [text, setText] = useState(initial)
  const problem = validate(text)

  const finish = (how: EndHow): void => {
    if (problem || text === initial) onCancel(how)
    else onConfirm(text, how)
  }
  useOutsidePointerDown(scope, () => finish('outside'))
  useFocusOnOpen(scope)

  return (
    <div
      ref={scope}
      data-inline-editor=""
      className={cx('group/field relative min-w-0 text-ui-sm select-text', className)}
      {...CONTAIN_EVENTS}
    >
      <Input
        mono
        autoFocus
        value={text}
        spellCheck={false}
        autoComplete="off"
        aria-label={t('inline.keyOf', { key: initial })}
        invalid={problem !== null}
        aria-describedby={problem ? errorId : undefined}
        title={problem ?? undefined}
        className="h-control-sm w-full"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          const move = navigationOf(event)
          if (move) {
            // Applies a valid key and moves on; an invalid one stays with its error.
            event.preventDefault()
            if (!problem) finish(move)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            if (!problem) finish('key')
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel('key')
          }
        }}
        {...{ [VALUE_FIELD_ATTRIBUTE]: '' }}
      />
      {problem && <InlineError id={errorId} message={problem} />}
    </div>
  )
}
