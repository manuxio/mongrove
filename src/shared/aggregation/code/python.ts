/**
 * Aggregation Query Code for Python with PyMongo: the pipeline as a list of stage dicts, run
 * with `collection.aggregate(pipeline)`. Values keep their BSON type like the find generator
 * (`src/shared/query/code/python.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { bsonImport, PythonConverter, pyString, STYLE } from '../../query/code/python'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregatePythonCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
): string {
  const converter = new PythonConverter()
  const pipeline = printStageList(
    stages,
    comments,
    { open: '[', close: ']', indent: '', step: '    ', comment: '#', trailingComma: true },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 1, inner.length)
  )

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
    'for document in collection.aggregate(pipeline):',
    '    print(document)',
    '',
    'client.close()',
    ''
  ].join('\n')
}
