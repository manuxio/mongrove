/**
 * Aggregation Query Code for Go with the official driver v2: the pipeline as a
 * `mongo.Pipeline` (a `[]bson.D`, so each stage elides its `bson.D` type), run with
 * `collection.Aggregate(ctx, pipeline)`. Values keep their BSON type like the find generator
 * (`src/shared/query/code/go.ts`).
 */
import {
  commentText,
  printChain,
  printNode,
  type CodeItem,
  type CodeNode
} from '../../query/code/common'
import { GoConverter, goString, STYLE, tabs } from '../../query/code/go'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

/** `options.Collation` fields by collation field; unknown fields have none. */
const COLLATION_FIELDS: Record<string, string> = {
  locale: 'Locale',
  caseLevel: 'CaseLevel',
  caseFirst: 'CaseFirst',
  strength: 'Strength',
  numericOrdering: 'NumericOrdering',
  alternate: 'Alternate',
  maxVariable: 'MaxVariable',
  normalization: 'Normalization',
  backwards: 'Backwards'
}

/** A collation document as an `&options.Collation{…}` literal. */
function collationNode(value: Record<string, unknown>, converter: GoConverter): CodeNode {
  const items: CodeItem[] = []
  for (const [key, item] of Object.entries(value)) {
    const field = COLLATION_FIELDS[key]
    if (field !== undefined) items.push({ prefix: `${field}: `, value: converter.convert(item, 1) })
  }
  return { open: '&options.Collation{', close: '}', pad: false, items }
}

/** `bson.D{…}` as an element of a `[]bson.D` literal: `{…}`. */
function elideType(node: CodeNode): CodeNode {
  if (typeof node === 'string') return node
  return { ...node, open: node.open.replace(/^bson\.D\{/, '{') }
}

export function buildAggregateGoCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new GoConverter()
  const indent = ' '.repeat(STYLE.indent)
  const pipeline = printStageList(
    stages,
    comments,
    {
      open: 'mongo.Pipeline{',
      close: '}',
      indent,
      step: indent,
      comment: '//',
      trailingComma: true
    },
    (value, inner) => printNode(elideType(converter.document(value, 0)), STYLE, 2, inner.length)
  )

  // Options are an `options.Aggregate()` builder; documents are declared first.
  const optionLines: string[] = []
  const calls: string[] = []
  const declare = (name: string, node: CodeNode): void => {
    const head = `${indent}${name} := `
    optionLines.push(head + printNode(node, STYLE, 1, head.length))
  }
  for (const option of aggregateCodeOptions(options)) {
    switch (option.name) {
      case 'allowDiskUse':
        calls.push('SetAllowDiskUse(true)')
        break
      case 'bypassDocumentValidation':
        calls.push('SetBypassDocumentValidation(true)')
        break
      case 'collation':
        declare('collation', collationNode(option.value, converter))
        calls.push('SetCollation(collation)')
        break
      case 'hint':
        if (typeof option.value === 'string') {
          calls.push(`SetHint(${goString(option.value)})`)
        } else {
          declare('hint', converter.document(option.value, 0))
          calls.push('SetHint(hint)')
        }
        break
      case 'let':
        declare('variables', converter.document(option.value, 0))
        calls.push('SetLet(variables)')
        break
    }
  }
  let args = 'ctx, pipeline'
  if (calls.length > 0) {
    const head = `${indent}opts := `
    const chain = printChain('options.Aggregate()', calls, {
      column: head.length,
      maxWidth: STYLE.maxWidth,
      continuation: indent.repeat(2),
      trailingDot: true
    })
    optionLines.push(head + chain)
    args += ', opts'
  }

  const std = ['context', 'fmt', 'log']
  if (converter.hex) std.push('encoding/hex')
  if (converter.math) std.push('math')
  if (converter.time) std.push('time')

  const lines = [
    'package main',
    '',
    'import (',
    ...std.sort().map((name) => `${indent}"${name}"`),
    '',
    `${indent}"go.mongodb.org/mongo-driver/v2/bson"`,
    `${indent}"go.mongodb.org/mongo-driver/v2/mongo"`,
    `${indent}"go.mongodb.org/mongo-driver/v2/mongo/options"`,
    ')',
    '',
    'func main() {',
    `${indent}ctx := context.Background()`,
    '',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}client, err := mongo.Connect(options.Client().ApplyURI("mongodb://localhost:27017"))`,
    `${indent}if err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    `${indent}defer client.Disconnect(ctx)`,
    `${indent}collection := client.Database(${goString(target.database)}).Collection(${goString(target.collection)})`,
    '',
    `${indent}pipeline := ${pipeline}`,
    ...optionLines,
    '',
    `${indent}cursor, err := collection.Aggregate(${args})`,
    `${indent}if err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    `${indent}defer cursor.Close(ctx)`,
    '',
    `${indent}for cursor.Next(ctx) {`,
    `${indent}${indent}var document bson.M`,
    `${indent}${indent}if err := cursor.Decode(&document); err != nil {`,
    `${indent}${indent}${indent}log.Fatal(err)`,
    `${indent}${indent}}`,
    `${indent}${indent}fmt.Println(document)`,
    `${indent}}`,
    `${indent}if err := cursor.Err(); err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    '}'
  ]
  if (converter.must) {
    lines.push(
      '',
      'func must[T any](value T, err error) T {',
      `${indent}if err != nil {`,
      `${indent}${indent}log.Fatal(err)`,
      `${indent}}`,
      `${indent}return value`,
      '}'
    )
  }
  return tabs([...lines, ''].join('\n'))
}
