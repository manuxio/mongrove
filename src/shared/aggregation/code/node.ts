/**
 * Aggregation Query Code for Node.js with the official `mongodb` driver: the pipeline as an
 * array of stage documents, run with `collection.aggregate(pipeline, options).toArray()` (the
 * options object only when there are options). Values keep
 * their BSON type like the find generator (`src/shared/query/code/node.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { jsString, NodeConverter, STYLE } from '../../query/code/node'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  aggregateOptionsDocument,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

export function buildAggregateNodeCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new NodeConverter()
  const indent = ' '.repeat(STYLE.indent)

  const pipeline = printStageList(
    stages,
    comments,
    { open: '[', close: ']', indent, step: indent, comment: '//', trailingComma: false },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 2, inner.length)
  )
  const body = [
    `${indent}const collection = client.db(${jsString(target.database)}).collection(${jsString(target.collection)})`,
    `${indent}const pipeline = ${pipeline}`
  ]
  const list = aggregateCodeOptions(options)
  if (list.length > 0) {
    const head = `${indent}const options = `
    const node = converter.document(aggregateOptionsDocument(list), 0)
    body.push(head + printNode(node, STYLE, 1, head.length))
  }
  const args = list.length > 0 ? 'pipeline, options' : 'pipeline'
  body.push(
    `${indent}const documents = await collection.aggregate(${args}).toArray()`,
    `${indent}console.log(documents)`
  )

  const names = ['MongoClient', ...[...converter.imports].sort()]
  const importList = {
    open: 'import {',
    close: "} from 'mongodb'",
    pad: true,
    items: names.map((name) => ({ prefix: '', value: name }))
  }
  return [
    printNode(importList, STYLE),
    '',
    `// ${commentText(comments.connectionString)}`,
    `const client = new MongoClient('mongodb://localhost:27017')`,
    '',
    'try {',
    ...body,
    '} finally {',
    `${indent}await client.close()`,
    '}',
    ''
  ].join('\n')
}
