/**
 * Aggregation Query Code for Node.js with the official `mongodb` driver: the pipeline as an
 * array of stage documents, run with `collection.aggregate(pipeline).toArray()`. Values keep
 * their BSON type like the find generator (`src/shared/query/code/node.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { jsString, NodeConverter, STYLE } from '../../query/code/node'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregateNodeCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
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
    `${indent}const pipeline = ${pipeline}`,
    `${indent}const documents = await collection.aggregate(pipeline).toArray()`,
    `${indent}console.log(documents)`
  ]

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
