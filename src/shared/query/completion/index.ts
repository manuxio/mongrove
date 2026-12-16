/**
 * Field-name autocompletion for shell-syntax fields (features/field-autocompletion.md).
 * Pure functions, shared so that the aggregation editor can reuse them.
 */
export {
  completionContext,
  rootScope,
  scanKeys,
  type CompletionContext,
  type CompletionFieldKind,
  type KeyScope,
  type KeyToken,
  type OperatorSet
} from './scan'
export {
  applyCompletion,
  completionItems,
  keyText,
  relativeFields,
  MAX_COMPLETION_ITEMS,
  type CompletionItem
} from './suggest'
export { closestName, editDistance, unknownFields, type UnknownField } from './field-check'
export { OPERATORS } from './operators'
