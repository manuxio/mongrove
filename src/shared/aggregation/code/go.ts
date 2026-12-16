/**
 * Aggregation Query Code for Go with the official driver v2: the pipeline as a
 * `mongo.Pipeline` (a `[]bson.D`, so each stage elides its `bson.D` type), run with
 * `collection.Aggregate(ctx, pipeline)`. Values keep their BSON type like the find generator
 * (`src/shared/query/code/go.ts`).
 */
import { commentText, printNode, type CodeNode } from '../../query/code/common'
import { GoConverter, goString, STYLE, tabs } from '../../query/code/go'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

/** `bson.D{…}` as an element of a `[]bson.D` literal: `{…}`. */
function elideType(node: CodeNode): CodeNode {
  if (typeof node === 'string') return node
  return { ...node, open: node.open.replace(/^bson\.D\{/, '{') }
}

export function buildAggregateGoCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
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
    '',
    `${indent}cursor, err := collection.Aggregate(ctx, pipeline)`,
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
