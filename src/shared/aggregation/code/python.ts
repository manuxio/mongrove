/**
 * Aggregation Query Code for Python with PyMongo: the pipeline as a list of stage dicts, run
 * with `collection.aggregate(pipeline)`. Values keep their BSON type like the find generator
 * (`src/shared/query/code/python.ts`).
 */
import { commentText, printNode, type CodeNode } from '../../query/code/common'
import { bsonImport, PythonConverter, pyString, STYLE } from '../../query/code/python'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  type AggregateCodeComments,
  type AggregateCodeOption,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

/** An option as a keyword argument value; a hint document is a list of (key, direction). */
function optionValue(option: AggregateCodeOption, converter: PythonConverter): CodeNode {
  switch (option.name) {
    case 'allowDiskUse':
    case 'bypassDocumentValidation':
      return 'True'
    case 'collation':
    case 'let':
      return converter.document(option.value, 0)
    case 'hint':
      return typeof option.value === 'string'
        ? pyString(option.value)
        : converter.sortList(option.value)
  }
}

export function buildAggregatePythonCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new PythonConverter()
  const pipeline = printStageList(
    stages,
    comments,
    { open: '[', close: ']', indent: '', step: '    ', comment: '#', trailingComma: true },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 1, inner.length)
  )
  // Options are keyword arguments of `aggregate`.
  const call: CodeNode = {
    open: 'collection.aggregate(',
    close: ')',
    pad: false,
    items: [
      { prefix: '', value: 'pipeline' },
      ...aggregateCodeOptions(options).map((option) => ({
        prefix: `${option.name}=`,
        value: optionValue(option, converter)
      }))
    ]
  }
  const loopHead = 'for document in '

  const imports: string[] = []
  if (converter.datetime) imports.push('from datetime import datetime, timezone')
  if (converter.uuid) imports.push('from uuid import UUID')
  if (imports.length > 0) imports.push('')
  if (converter.bson.size > 0) imports.push(bsonImport([...converter.bson].sort()))
  imports.push('from pymongo import MongoClient')

  return [
    ...imports,
    '',
    `# ${commentText(comments.connectionString)}`,
    `client = MongoClient("mongodb://localhost:27017")`,
    `collection = client[${pyString(target.database)}][${pyString(target.collection)}]`,
    '',
    `pipeline = ${pipeline}`,
    '',
    `${loopHead}${printNode(call, STYLE, 0, loopHead.length)}:`,
    '    print(document)',
    '',
    'client.close()',
    ''
  ].join('\n')
}
