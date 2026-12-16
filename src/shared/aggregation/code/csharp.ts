/**
 * Aggregation Query Code for C# with the official .NET driver: the pipeline as a
 * `BsonDocument[]` (implicitly a `PipelineDefinition`), run with
 * `collection.Aggregate<BsonDocument>(pipeline)`. Values keep their BSON type like the find
 * generator (`src/shared/query/code/csharp.ts`).
 */
import { commentText, printNode } from '../../query/code/common'
import { CSharpConverter, csString, STYLE } from '../../query/code/csharp'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregateCSharpCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
): string {
  const converter = new CSharpConverter()
  const indent = ' '.repeat(STYLE.indent)
  const pipeline = printStageList(
    stages,
    comments,
    {
      open: 'new BsonDocument[]\n{',
      close: '}',
      indent: '',
      step: indent,
      comment: '//',
      trailingComma: true
    },
    (value, inner) => printNode(converter.document(value, 0), STYLE, 1, inner.length)
  )
  const declaration = stages.length === 0 ? 'Array.Empty<BsonDocument>()' : pipeline

  return [
    'using System;',
    'using MongoDB.Bson;',
    'using MongoDB.Driver;',
    '',
    `// ${commentText(comments.connectionString)}`,
    'var client = new MongoClient("mongodb://localhost:27017");',
    `var collection = client.GetDatabase(${csString(target.database)})`,
    `${indent}.GetCollection<BsonDocument>(${csString(target.collection)});`,
    '',
    `var pipeline = ${declaration};`,
    '',
    'var documents = collection.Aggregate<BsonDocument>(pipeline).ToList();',
    'foreach (var document in documents)',
    '{',
    `${indent}Console.WriteLine(document);`,
    '}',
    ''
  ].join('\n')
}
