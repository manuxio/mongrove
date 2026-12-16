/**
 * Aggregation Query Code for C# with the official .NET driver: the pipeline as a
 * `BsonDocument[]` (implicitly a `PipelineDefinition`), run with
 * `collection.Aggregate<BsonDocument>(pipeline)`. Values keep their BSON type like the find
 * generator (`src/shared/query/code/csharp.ts`).
 */
import {
  commentText,
  printNode,
  wrapNode,
  type CodeItem,
  type CodeNode
} from '../../query/code/common'
import { CSharpConverter, csString, STYLE } from '../../query/code/csharp'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  type AggregateCodeComments,
  type AggregateCodeOption,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

/** An option as an `AggregateOptions` initializer item. */
function optionItem(option: AggregateCodeOption, converter: CSharpConverter): CodeItem {
  switch (option.name) {
    case 'allowDiskUse':
      return { prefix: 'AllowDiskUse = ', value: 'true' }
    case 'bypassDocumentValidation':
      return { prefix: 'BypassDocumentValidation = ', value: 'true' }
    case 'collation':
      return {
        prefix: 'Collation = ',
        value: wrapNode('Collation.FromBsonDocument(', converter.document(option.value, 0), ')')
      }
    case 'hint':
      return {
        prefix: 'Hint = ',
        value:
          typeof option.value === 'string'
            ? `new BsonString(${csString(option.value)})`
            : converter.document(option.value, 0)
      }
    case 'let':
      return { prefix: 'Let = ', value: converter.document(option.value, 0) }
  }
}

export function buildAggregateCSharpCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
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
  const list = aggregateCodeOptions(options)
  const optionLines: string[] = []
  if (list.length > 0) {
    const head = 'var options = '
    const node: CodeNode = {
      open: 'new AggregateOptions {',
      close: '}',
      pad: true,
      items: list.map((option) => optionItem(option, converter))
    }
    optionLines.push(`${head}${printNode(node, STYLE, 0, head.length)};`)
  }
  const args = list.length > 0 ? 'pipeline, options' : 'pipeline'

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
    ...optionLines,
    '',
    `var documents = collection.Aggregate<BsonDocument>(${args}).ToList();`,
    'foreach (var document in documents)',
    '{',
    `${indent}Console.WriteLine(document);`,
    '}',
    ''
  ].join('\n')
}
