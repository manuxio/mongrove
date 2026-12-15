import { BSON_TYPE_NAMES } from '@renderer/features/results/bson-types'
import type { EditableType } from '@shared/documents/typed-values'

/** Short, untranslated name of a type (type trigger, Changes tab): `Int64`, `ObjectId`. */
export function typeName(type: EditableType | null): string {
  return type === null ? '' : BSON_TYPE_NAMES[type]
}
