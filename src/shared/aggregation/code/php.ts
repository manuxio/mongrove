/**
 * Aggregation Query Code for PHP with the `mongodb/mongodb` library: the pipeline as an array
 * of stage documents, run with `$collection->aggregate($pipeline)`. Values keep their BSON
 * type like the find generator (`src/shared/query/code/php.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { PhpConverter, phpString, STYLE } from '../../query/code/php'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  aggregateOptionsDocument,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

export function buildAggregatePhpCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new PhpConverter()
  const pipeline = printStageList(
    stages,
    comments,
    { open: '[', close: ']', indent: '', step: '    ', comment: '//', trailingComma: true },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 1, inner.length)
  )
  const list = aggregateCodeOptions(options)
  const optionLines: string[] = []
  if (list.length > 0) {
    const head = '$options = '
    const node = converter.document(aggregateOptionsDocument(list), 0, true)
    optionLines.push(`${head}${printNode(node, STYLE, 0, head.length)};`)
  }
  const args = list.length > 0 ? '$pipeline, $options' : '$pipeline'

  const uses = [...[...converter.bson].map((name) => `MongoDB\\BSON\\${name}`), 'MongoDB\\Client']
  return [
    '<?php',
    '',
    "require 'vendor/autoload.php';",
    '',
    ...uses.sort().map((name) => `use ${name};`),
    '',
    `// ${commentText(comments.connectionString)}`,
    `$client = new Client('mongodb://localhost:27017');`,
    `$collection = $client->selectCollection(${phpString(target.database)}, ${phpString(target.collection)});`,
    '',
    `$pipeline = ${pipeline};`,
    ...optionLines,
    '',
    `$cursor = $collection->aggregate(${args});`,
    'foreach ($cursor as $document) {',
    '    var_dump($document);',
    '}',
    ''
  ].join('\n')
}
