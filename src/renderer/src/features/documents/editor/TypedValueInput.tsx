/**
 * Type menu + value field, as in a row of the editor's Fields tab. Used by the editor and
 * by inline editing in the tree and table views.
 *
 * The component keeps the text as typed: an invalid text stays in the field (with its error)
 * while the parent keeps the last valid value. Changing the type converts the value when
 * possible (`"20117"` → Int64 20117); otherwise the text stays and is checked for the new
 * type.
 *
 * Keyboard: Alt+↓ opens the type menu (the focus comes back to the value field when it
 * closes). Inline (`compact`): Enter confirms, Escape cancels, Tab / Shift+Tab / ↓ / ↑ ask
 * to move to another edit (`onNavigate`, only with a valid value; Tab never moves between
 * the type menu and the value field).
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { childCount } from '@renderer/features/results/bson-types'
import { cx } from '@renderer/components/ui/cx'
import { fieldClass, Input } from '@renderer/components/ui/Input'
import { CheckIcon, ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import {
  MORE_TYPES,
  PRIMARY_TYPES,
  convertValue,
  formatEditableValue,
  isContainer,
  parseEditableValue,
  typeMenuLabel,
  type EditableType,
  type TypedValueResult
} from '@shared/documents/typed-values'
import type { EditNavigation } from '@renderer/features/results/edit-navigation'
import { navigationOf, VALUE_FIELD_ATTRIBUTE } from '../inline-edit'
import { InlineError } from './InlineError'
import { typeName } from './type-names'

export interface TypedValueInputProps {
  /** Current value (decoded BSON value). */
  value: unknown
  type: EditableType
  /**
   * Called on every valid change with the new value and type; `error` is set (an i18n key
   * of `documentEditor`, already translated by the component) while the text is invalid.
   */
  onChange: (next: { value: unknown; type: EditableType } | { error: string }) => void
  /** Inline mode: compact, Enter confirms, Escape cancels. */
  compact?: boolean
  onConfirm?: () => void
  onCancel?: () => void
  /** Inline mode: Tab, Shift+Tab, ↓ or ↑ with a valid value (see `navigationOf`). */
  onNavigate?: (move: EditNavigation) => void
  autoFocus?: boolean
  disabled?: boolean
  /** Accessible name, already translated (e.g. "Value of customerId"). */
  ariaLabel: string
  /** Accessible name of the type menu, already translated (defaults to `ariaLabel`). */
  typeAriaLabel?: string
  /**
   * Places the type menu and the value field (default: side by side). The tree view puts the
   * menu in the Key column and the field in the Value column.
   */
  layout?: (parts: { typeMenu: ReactNode; value: ReactNode }) => ReactNode
}

type Problem = Extract<TypedValueResult, { ok: false }>

interface LocalState {
  /** The props this state was built from. */
  sourceValue: unknown
  sourceType: EditableType
  /** The type shown (may differ from the prop while the text is invalid for it). */
  type: EditableType
  text: string
  problem: Problem | null
  /** The last value sent to the parent: when it comes back as a prop, the text is kept. */
  emitted: unknown
}

function initialState(value: unknown, type: EditableType): LocalState {
  return {
    sourceValue: value,
    sourceType: type,
    type,
    text: formatEditableValue(value, type),
    problem: null,
    emitted: value
  }
}

const NO_TEXT_FIELD: ReadonlySet<EditableType> = new Set(['null', 'minKey', 'maxKey'])

export function TypedValueInput({
  value,
  type,
  onChange,
  compact = false,
  onConfirm,
  onCancel,
  onNavigate,
  autoFocus = false,
  disabled = false,
  ariaLabel,
  typeAriaLabel,
  layout
}: TypedValueInputProps): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  const errorId = useId()
  const [state, setState] = useState<LocalState>(() => initialState(value, type))
  const [menuOpen, setMenuOpen] = useState(false)
  // The menu was opened with Alt+↓: give the focus back to the value field when it closes.
  const openedByShortcut = useRef(false)
  const scope = useRef<HTMLDivElement>(null)

  // Follow the props when they change from outside (another row, Discard, JSON tab); keep the
  // text as typed when the change is the echo of our own onChange.
  let current = state
  if (value !== state.sourceValue || type !== state.sourceType) {
    const echo = value === state.emitted && type === state.type
    current = echo ? { ...state, sourceValue: value, sourceType: type } : initialState(value, type)
    setState(current)
  }

  const problemText = (problem: Problem): string => t(problem.code, problem.values ?? {})

  const apply = (next: LocalState, result: TypedValueResult): void => {
    if (result.ok) {
      setState({ ...next, problem: null, emitted: result.value })
      onChange({ value: result.value, type: next.type })
    } else {
      setState({ ...next, problem: result })
      onChange({ error: problemText(result) })
    }
  }

  const changeText = (text: string): void => {
    apply({ ...current, text }, parseEditableValue(text, current.type))
  }

  const changeType = (nextType: EditableType): void => {
    if (nextType === current.type) return
    const alwaysConverts = isContainer(nextType) || NO_TEXT_FIELD.has(nextType)
    const converted =
      current.problem && !alwaysConverts
        ? parseEditableValue(current.text, nextType)
        : convertValue(current.emitted, nextType)
    if (converted.ok) {
      const text = isContainer(nextType) ? '' : formatEditableValue(converted.value, nextType)
      apply({ ...current, type: nextType, text }, converted)
      return
    }
    // Keep the text and check it for the new type (it may still be valid as typed).
    apply({ ...current, type: nextType }, parseEditableValue(current.text, nextType))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // Keys of the open type menu (in a portal, bubbled by React) belong to the menu.
    if (event.target instanceof Element && event.target.closest('[role="menu"]')) return
    if (event.key === 'ArrowDown' && event.altKey && !event.ctrlKey && !event.metaKey) {
      if (disabled) return
      event.preventDefault()
      event.stopPropagation()
      openedByShortcut.current = true
      setMenuOpen(true)
      return
    }
    if (!compact) return
    const move = navigationOf(event)
    // ↓ / ↑ on the type menu's button open the menu (Radix).
    const onMenuButton =
      event.target instanceof Element && event.target.closest('[aria-haspopup]') !== null
    if (move && !(onMenuButton && (move === 'down' || move === 'up'))) {
      event.preventDefault()
      event.stopPropagation()
      if (!current.problem) onNavigate?.(move)
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      if (!current.problem) onConfirm?.()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel?.()
    }
  }

  const height = compact ? 'h-control-sm' : undefined
  const invalid = current.problem !== null
  const problem = current.problem ? problemText(current.problem) : null
  const valueField = { [VALUE_FIELD_ATTRIBUTE]: '' }

  const typeMenu = (
    <TypeMenu
      type={current.type}
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open)
        if (open) return
        // Leaving the menu with Escape or a choice, back to the value field.
        if (!openedByShortcut.current) return
        openedByShortcut.current = false
        window.setTimeout(() => {
          scope.current?.querySelector<HTMLElement>(`[${VALUE_FIELD_ATTRIBUTE}]`)?.focus()
        }, 0)
      }}
      shortcutHint={t('typeMenu.shortcut')}
      onSelect={changeType}
      disabled={disabled}
      compact={compact}
      ariaLabel={typeAriaLabel ?? ariaLabel}
      moreLabel={t('typeMenu.more')}
    />
  )
  const valueSlot = (
    // The error floats under the field (InlineError): the row keeps its height.
    <div className="group/field relative min-w-0 flex-1">
      {current.type === 'boolean' ? (
        <label
          className={fieldClass({
            mono: true,
            className: cx('flex items-center gap-2', height)
          })}
        >
          <input
            type="checkbox"
            checked={current.emitted === true}
            disabled={disabled}
            autoFocus={autoFocus}
            aria-label={ariaLabel}
            onChange={(event) =>
              apply(
                { ...current, text: String(event.target.checked) },
                { ok: true, value: event.target.checked }
              )
            }
            className="size-4 shrink-0 accent-accent"
            {...valueField}
          />
          <span>{String(current.emitted === true)}</span>
        </label>
      ) : NO_TEXT_FIELD.has(current.type) ? (
        <span aria-hidden="true" />
      ) : isContainer(current.type) ? (
        <span className="block truncate font-mono text-fg-muted">
          {current.type === 'array'
            ? t('fields.arraySummary', { count: childCount(current.emitted) })
            : t('fields.objectSummary', { count: childCount(current.emitted) })}
        </span>
      ) : (
        <Input
          mono
          value={current.text}
          onChange={(event) => changeText(event.target.value)}
          readOnly={disabled}
          autoFocus={autoFocus}
          spellCheck={false}
          autoComplete="off"
          aria-label={ariaLabel}
          invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          title={problem ?? undefined}
          className={cx('w-full', height)}
          {...valueField}
        />
      )}
      {problem && <InlineError id={errorId} message={problem} />}
    </div>
  )

  return (
    <div
      ref={scope}
      className={cx(
        layout ? 'contents' : 'flex min-w-0 items-center gap-2',
        compact ? 'text-ui-sm' : undefined
      )}
      onKeyDown={onKeyDown}
    >
      {layout ? (
        layout({ typeMenu, value: valueSlot })
      ) : (
        <>
          {typeMenu}
          {valueSlot}
        </>
      )}
    </div>
  )
}

function TypeMenu({
  type,
  open,
  onOpenChange,
  shortcutHint,
  onSelect,
  disabled,
  compact,
  ariaLabel,
  moreLabel
}: {
  type: EditableType
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Tooltip naming the keyboard shortcut (Alt+↓ from the value field). */
  shortcutHint: string
  onSelect: (type: EditableType) => void
  disabled: boolean
  compact: boolean
  ariaLabel: string
  moreLabel: string
}): React.JSX.Element {
  const width = compact ? 'w-28' : 'w-36'
  const trigger = fieldClass({
    className: cx(
      'flex shrink-0 items-center justify-between gap-1 text-left',
      width,
      compact && 'h-control-sm'
    )
  })
  if (disabled) {
    return <span className={cx(trigger, 'text-fg-muted')}>{typeName(type)}</span>
  }
  const item = (candidate: EditableType): React.JSX.Element => (
    <DropdownMenu.Item key={candidate} className={MENU_ITEM} onSelect={() => onSelect(candidate)}>
      <span className="flex size-3.5 shrink-0 items-center [&_svg]:size-3.5">
        {candidate === type && <CheckIcon />}
      </span>
      {typeMenuLabel(candidate)}
    </DropdownMenu.Item>
  )
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger
        className={trigger}
        aria-label={ariaLabel}
        aria-keyshortcuts="Alt+ArrowDown"
        title={shortcutHint}
      >
        <span className="truncate">{typeName(type)}</span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={cx(MENU_CONTENT, 'max-h-96')}>
          {PRIMARY_TYPES.map(item)}
          <DropdownMenu.Separator className={MENU_SEPARATOR} />
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={MENU_ITEM}>
              <span className="size-3.5 shrink-0" />
              {moreLabel}
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent sideOffset={4} className={MENU_CONTENT}>
                {MORE_TYPES.map(item)}
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
