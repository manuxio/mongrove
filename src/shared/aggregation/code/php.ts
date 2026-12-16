/**
 * Aggregation Query Code for PHP with the `mongodb/mongodb` library: the pipeline as an array
 * of stage documents, run with `$collection->aggregate($pipeline)`. Values keep their BSON
 * type like the find generator (`src/shared/query/code/php.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { PhpConverter, phpString, STYLE } from '../../query/code/php'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregatePhpCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
): string {
  const converter = new PhpConverter()
  const pipeline = printStageList(
    stages,
    comments,
    { open: '[', close: ']', indent: '', step: '    ', comment: '//', trailingComma: true },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 1, inner.length)
  )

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
    '',
    '$cursor = $collection->aggregate($pipeline);',
    'foreach ($cursor as $document) {',
    '    var_dump($document);',
    '}',
    ''
  ].join('\n')
}
