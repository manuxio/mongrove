import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { Popover } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import type { SampledField } from '@shared/types/schema-sample'
import { cx } from '@renderer/components/ui/cx'
import { Input } from '@renderer/components/ui/Input'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT } from '@renderer/components/ui/menu'
import { useSchemaSample } from '../autocomplete/schema-cache'

const MAX_OPTIONS = 60

/** Sampled fields matching the text: prefix first, then a dotted segment, then anywhere. */
export function matchFields(fields: readonly SampledField[], text: string): SampledField[] {
  const query = text.trim().toLowerCase()
  if (query === '') return fields.slice(0, MAX_OPTIONS)
  const rank = (path: string): number => {
    const lower = path.toLowerCase()
    if (lower.startsWith(query)) return 0
    if (lower.split('.').some((segment) => segment.startsWith(query))) return 1
    return lower.includes(query) ? 2 : 3
  }
  return fields
    .map((field) => ({ field, rank: rank(field.path) }))
    .filter((entry) => entry.rank < 3)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.field.path.split('.').length - b.field.path.split('.').length ||
        a.field.path.localeCompare(b.field.path)
    )
    .slice(0, MAX_OPTIONS)
    .map((entry) => entry.field)
}

export interface FieldPickerProps {
  value: string
  onChange: (value: string) => void
  target: CollectionRef
  /** Accessible name (already translated). */
  ariaLabel: string
  placeholder?: string
  invalid?: boolean
  describedBy?: string
  className?: string
  autoFocus?: boolean
}

/**
 * Field path combo box (features/bulk-changes.md, "Field"): the collection's sampled paths
 * with their BSON types; any other path can be typed. ↓ / Alt+↓ open the list, ↑ / ↓ move,
 * Enter accepts, Esc closes. The focus never leaves the input.
 */
export function FieldPicker({
  value,
  onChange,
  target,
  ariaLabel,
  placeholder,
  invalid,
  describedBy,
  className,
  autoFocus
}: FieldPickerProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const listId = useId()
  const { entry, load } = useSchemaSample(target)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const options = useMemo(() => matchFields(entry?.sample?.fields ?? [], value), [entry, value])
  const shown = open && (options.length > 0 || entry?.status === 'loading')
  const optionId = (index: number): string => `${listId}-${index}`

  const accept = (index: number): void => {
    const option = options[index]
    if (option) onChange(option.path)
    setOpen(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!shown) {
        setOpen(true)
        setActive(0)
        load()
        return
      }
      setActive((index) => (options.length === 0 ? 0 : (index + 1) % options.length))
    } else if (event.key === 'ArrowUp' && shown) {
      event.preventDefault()
      setActive((index) =>
        options.length === 0 ? 0 : (index - 1 + options.length) % options.length
      )
    } else if (event.key === 'Enter' && shown && options[active]) {
      event.preventDefault()
      accept(active)
    } else if (event.key === 'Escape' && shown) {
      // Close the list, not the dialog.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <Popover.Root open={shown} onOpenChange={(next) => !next && setOpen(false)}>
      <Popover.Anchor asChild>
        <div className={cx('relative min-w-0', className)}>
          <Input
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={shown}
            aria-controls={shown ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={shown && options[active] ? optionId(active) : undefined}
            aria-describedby={describedBy}
            invalid={invalid}
            mono
            value={value}
            placeholder={placeholder}
            autoFocus={autoFocus}
            spellCheck={false}
            autoComplete="off"
            className="w-full"
            onFocus={() => load()}
            onBlur={() => setOpen(false)}
            onChange={(event) => {
              onChange(event.target.value)
              setOpen(true)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          // The input keeps the focus: pressing an option must not blur it.
          onMouseDown={(event) => event.preventDefault()}
          className={cx(MENU_CONTENT, 'max-h-72 w-[var(--radix-popover-trigger-width)] min-w-64')}
        >
          {entry?.status === 'loading' && options.length === 0 ? (
            <p className="flex items-center gap-2 px-2 py-1.5 text-fg-muted">
              <SpinnerIcon className="size-3.5" />
              {t('field.sampling')}
            </p>
          ) : (
            <ul id={listId} role="listbox" aria-label={ariaLabel} className="flex flex-col">
              {options.map((option, index) => (
                <li
                  key={option.path}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => accept(index)}
                  className={cx(
                    'flex cursor-default items-center gap-2 rounded-chip px-2 py-1.5',
                    index === active && 'bg-hover'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{option.path}</span>
                  <span className="shrink-0 font-mono text-ui-xs text-fg-muted">
                    {option.types
                      .slice(0, 2)
                      .map((type) => type.type)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
