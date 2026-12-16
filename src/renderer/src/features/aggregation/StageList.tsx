import { useState, type DragEvent, type KeyboardEvent } from 'react'
import { ContextMenu, DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { STAGE_OPERATOR_NAMES } from '@shared/aggregation/operators'
import { stageSummary } from '@shared/aggregation/pipeline'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { cx } from '@renderer/components/ui/cx'
import { PlusIcon } from '../../app/icons'
import {
  addStage,
  createStage,
  moveStage,
  removeStage,
  updateStage,
  type StageState
} from './state'
import type { AggregationController } from './use-aggregation-controller'

const DRAG_TYPE = 'application/x-mongrove-stage'

/** Menu of stage operators (operator names are MongoDB names: not translated). */
export function OperatorMenuItems({
  onSelect
}: {
  onSelect: (operator: string) => void
}): React.JSX.Element {
  return (
    <>
      {STAGE_OPERATOR_NAMES.map((operator) => (
        <DropdownMenu.Item
          key={operator}
          className={cx(MENU_ITEM, 'font-mono')}
          onSelect={() => onSelect(operator)}
        >
          {operator}
        </DropdownMenu.Item>
      ))}
    </>
  )
}

/**
 * The Pipeline panel (mockup 03): stages with a checkbox to enable / disable each one, add
 * (operator menu), delete, move up / down (buttons, Alt+↑ / Alt+↓, drag and drop).
 */
export function StageList({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { state, update, validation } = controller
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  const select = (id: string): void => update((s) => ({ ...s, selectedStageId: id }))
  const move = (id: string, toIndex: number): void => update((s) => moveStage(s, id, toIndex))
  const add = (operator: string): void =>
    update((s) => addStage(s, createStage(operator), s.selectedStageId))

  const onRowKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number, id: string): void => {
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      move(id, index + (event.key === 'ArrowUp' ? -1 : 1))
    } else if (!event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      const next = state.stages[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (next) {
        select(next.id)
        const list = event.currentTarget.parentElement
        window.requestAnimationFrame(() =>
          list?.querySelector<HTMLElement>(`[data-stage-id="${next.id}"]`)?.focus()
        )
      }
    } else if (event.key === 'Delete' && event.target === event.currentTarget) {
      event.preventDefault()
      update((s) => removeStage(s, id))
    }
  }

  const onDragOver = (event: DragEvent<HTMLLIElement>, index: number): void => {
    if (!dragging || !event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    setDropIndex(event.clientY < rect.top + rect.height / 2 ? index : index + 1)
  }

  const onDrop = (event: DragEvent): void => {
    if (!dragging || dropIndex === null) return
    event.preventDefault()
    const from = state.stages.findIndex((stage) => stage.id === dragging)
    // The drop index counts the dragged stage itself when it is above the drop point.
    move(dragging, from < dropIndex ? dropIndex - 1 : dropIndex)
    setDragging(null)
    setDropIndex(null)
  }

  return (
    <section
      aria-label={t('pipeline.label')}
      className="flex min-h-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h2 className="font-semibold text-fg">{t('pipeline.title')}</h2>
        <span className="text-ui-sm text-fg-muted">
          {t('pipeline.count', { count: state.stages.length })}
        </span>
      </header>
      <ol
        aria-label={t('pipeline.stages')}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropIndex(null)
        }}
        onDrop={onDrop}
      >
        {state.stages.map((stage, index) => (
          <StageRow
            key={stage.id}
            stage={stage}
            index={index}
            last={index === state.stages.length - 1}
            selected={stage.id === state.selectedStageId}
            invalid={validation.stages[stage.id]?.ok === false}
            dropBefore={dropIndex === index}
            dropAfter={dropIndex === index + 1 && index === state.stages.length - 1}
            onSelect={() => select(stage.id)}
            onToggle={(enabled) => update((s) => updateStage(s, stage.id, { enabled }))}
            onMove={(toIndex) => move(stage.id, toIndex)}
            onDelete={() => update((s) => removeStage(s, stage.id))}
            onDuplicate={() =>
              update((s) =>
                addStage(
                  s,
                  { ...createStage(stage.operator, stage.body), name: stage.name },
                  stage.id
                )
              )
            }
            onKeyDown={(event) => onRowKeyDown(event, index, stage.id)}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, stage.id)
              event.dataTransfer.effectAllowed = 'move'
              setDragging(stage.id)
            }}
            onDragEnd={() => {
              setDragging(null)
              setDropIndex(null)
            }}
            onDragOver={(event) => onDragOver(event, index)}
          />
        ))}
        <li className="mt-1">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="secondary" className="w-full border-dashed">
                <PlusIcon className="size-3.5" />
                {t('pipeline.add')}
                <ChevronDownIcon className="size-3.5" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={4}
                className={cx(MENU_CONTENT, 'max-h-80 overflow-y-auto')}
                aria-label={t('pipeline.addMenu')}
              >
                <OperatorMenuItems onSelect={add} />
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </li>
      </ol>
      <p className="border-t border-border px-3 py-2 text-ui-sm text-fg-muted">
        {t('pipeline.hint')}
      </p>
    </section>
  )
}

interface StageRowProps {
  stage: StageState
  index: number
  last: boolean
  selected: boolean
  invalid: boolean
  dropBefore: boolean
  dropAfter: boolean
  onSelect: () => void
  onToggle: (enabled: boolean) => void
  onMove: (toIndex: number) => void
  onDelete: () => void
  onDuplicate: () => void
  onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => void
  onDragStart: (event: DragEvent<HTMLLIElement>) => void
  onDragEnd: () => void
  onDragOver: (event: DragEvent<HTMLLIElement>) => void
}

function StageRow({
  stage,
  index,
  last,
  selected,
  invalid,
  dropBefore,
  dropAfter,
  onSelect,
  onToggle,
  onMove,
  onDelete,
  onDuplicate,
  onKeyDown,
  onDragStart,
  onDragEnd,
  onDragOver
}: StageRowProps): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const label = stage.name || stageSummary(stage.body, 40)
  const number = index + 1
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <li
          data-stage-id={stage.id}
          draggable
          tabIndex={selected ? 0 : -1}
          aria-current={selected ? 'true' : undefined}
          aria-label={t('stage.rowLabel', { number, operator: stage.operator })}
          onClick={onSelect}
          onFocus={(event) => {
            if (event.target === event.currentTarget && !selected) onSelect()
          }}
          onKeyDown={onKeyDown}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragOver={onDragOver}
          className={cx(
            'group flex min-h-control cursor-default items-center gap-2 rounded-control border px-2 py-1 select-none',
            selected ? 'border-accent bg-accent-subtle' : 'border-transparent hover:bg-hover',
            dropBefore && 'shadow-[inset_0_2px_0_var(--color-accent)]',
            dropAfter && 'shadow-[inset_0_-2px_0_var(--color-accent)]'
          )}
        >
          <input
            type="checkbox"
            checked={stage.enabled}
            onChange={(event) => onToggle(event.target.checked)}
            onClick={(event) => event.stopPropagation()}
            aria-label={t('stage.enable', { number })}
            className="size-4 shrink-0 accent-accent"
          />
          <span className="w-4 shrink-0 text-right text-ui-sm text-fg-muted tabular-nums">
            {number}
          </span>
          <span
            className={cx(
              'shrink-0 font-mono',
              stage.enabled ? 'text-accent-text' : 'text-fg-muted line-through'
            )}
          >
            {stage.operator}
          </span>
          <span
            className={cx(
              'min-w-0 flex-1 truncate text-ui-sm',
              stage.enabled ? 'text-fg' : 'text-fg-muted'
            )}
            title={label}
          >
            {label}
            {!stage.enabled && ` ${t('stage.off')}`}
          </span>
          {invalid && (
            <span
              role="img"
              aria-label={t('stage.invalid')}
              title={t('stage.invalid')}
              className="size-2 shrink-0 rounded-full bg-danger"
            />
          )}
          <span className="flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            <IconButton
              size="xs"
              label={t('stage.moveUp')}
              disabled={index === 0}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation()
                onMove(index - 1)
              }}
            >
              <ChevronDownIcon className="rotate-180" />
            </IconButton>
            <IconButton
              size="xs"
              label={t('stage.moveDown')}
              disabled={last}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation()
                onMove(index + 1)
              }}
            >
              <ChevronDownIcon />
            </IconButton>
          </span>
        </li>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={MENU_CONTENT}
          aria-label={t('stage.menu', { number, operator: stage.operator })}
        >
          <ContextMenu.Item className={MENU_ITEM} onSelect={() => onToggle(!stage.enabled)}>
            {stage.enabled ? t('stage.disable') : t('stage.enableItem')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={MENU_ITEM}
            disabled={index === 0}
            onSelect={() => onMove(index - 1)}
          >
            {t('stage.moveUp')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={MENU_ITEM}
            disabled={last}
            onSelect={() => onMove(index + 1)}
          >
            {t('stage.moveDown')}
          </ContextMenu.Item>
          <ContextMenu.Item className={MENU_ITEM} onSelect={onDuplicate}>
            {t('stage.duplicate')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={MENU_SEPARATOR} />
          <ContextMenu.Item className={MENU_ITEM} onSelect={onDelete}>
            {t('stage.delete')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
