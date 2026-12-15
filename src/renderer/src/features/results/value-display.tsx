import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { formatShellValue } from '@shared/query/shell-format'
import {
  BSON_TYPE_NAMES,
  childCount,
  compactValue,
  displayValue,
  isContainerType,
  toneOf,
  type BsonType,
  type ValueTone
} from './bson-types'
import { copyText as writeClipboard } from '@renderer/lib/clipboard'

/**
 * Syntax colours by value type (mockups 01 and 02): theme tokens `--mg-syntax-*` in
 * app/styles.css, checked for contrast on the light and dark surfaces.
 */
export const TONE_CLASSES: Record<ValueTone, string> = {
  objectId: 'text-syntax-objectid',
  string: 'text-syntax-string',
  number: 'text-syntax-number',
  boolean: 'text-syntax-boolean',
  date: 'text-fg',
  null: 'text-fg-muted italic',
  other: 'text-syntax-other',
  container: 'text-fg-muted'
}

/** BSON type name for the Type column (never translated). */
export function typeName(type: BsonType): string {
  return BSON_TYPE_NAMES[type]
}

/** Returns a function giving the `{ n fields }` / `[ n elements ]` summary of a container. */
export function useContainerSummary(): (value: unknown, type: BsonType) => string {
  const { t } = useTranslation('results')
  return useCallback(
    (value: unknown, type: BsonType) =>
      type === 'array'
        ? t('summary.elements', { count: childCount(value) })
        : t('summary.fields', { count: childCount(value) }),
    [t]
  )
}

interface ValueTextProps {
  value: unknown
  type: BsonType
  /** `shell` for the tree (ObjectId("…"), quoted strings), `compact` for table cells. */
  format: 'shell' | 'compact'
  summary: (value: unknown, type: BsonType) => string
  className?: string
}

/** One value, coloured by type. Containers show their summary. */
export function ValueText({
  value,
  type,
  format,
  summary,
  className = ''
}: ValueTextProps): React.JSX.Element {
  const text = isContainerType(type)
    ? summary(value, type)
    : format === 'shell'
      ? displayValue(value, type)
      : compactValue(value, type)
  return (
    <span className={`truncate font-mono ${TONE_CLASSES[toneOf(type)]} ${className}`}>{text}</span>
  )
}

/** Value in shell syntax, as copied to the clipboard (PROJECT.md §23, default format). */
export function shellText(value: unknown): string {
  return formatShellValue(value, 2)
}

export function copyText(text: string): void {
  writeClipboard(text).catch(() => {
    // Clipboard access can be refused (window not focused); nothing else to do.
  })
}
