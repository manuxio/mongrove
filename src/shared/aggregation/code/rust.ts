/**
 * Aggregation Query Code for Rust with the official `mongodb` crate 3.x: the pipeline as a
 * `Vec<Document>` of `doc!` stages, run with `collection.aggregate(pipeline).await?`. Values
 * keep their BSON type like the find generator (`src/shared/query/code/rust.ts`).
 */
import { commentText, printChain, printNode, wrapNode } from '../../query/code/common'
import { bsonUse, RustConverter, rustString, STYLE } from '../../query/code/rust'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

export function buildAggregateRustCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new RustConverter()
  const indent = ' '.repeat(STYLE.indent)
  const pipeline = printStageList(
    stages,
    comments,
    { open: 'vec![', close: ']', indent, step: indent, comment: '//', trailingComma: false },
    (value, inner) => printNode(converter.document(value, 0, 'doc! {'), STYLE, 2, inner.length)
  )
  // An empty `vec![]` needs its element type.
  const hasStages = stages.some((stage) => stage.state === 'value')
  const declaration = hasStages ? 'let pipeline' : 'let pipeline: Vec<Document>'

  const chainStyle = { maxWidth: STYLE.maxWidth, continuation: indent.repeat(2) }
  const collectionHead = `${indent}let collection = `
  const collection = printChain(
    'client',
    [
      `database(${rustString(target.database)})`,
      `collection::<Document>(${rustString(target.collection)})`
    ],
    { ...chainStyle, column: collectionHead.length + 1 }
  )

  // Options are setters on the `aggregate` action; documents are declared first.
  const optionLines: string[] = []
  const calls: string[] = []
  const driverUses = new Set<string>()
  const declare = (
    name: string,
    open: string,
    value: Record<string, unknown>,
    close = ''
  ): void => {
    const head = `${indent}let ${name} = `
    const node = wrapNode('', converter.document(value, 0, open), close)
    optionLines.push(`${head}${printNode(node, STYLE, 1, head.length)};`)
  }
  for (const option of aggregateCodeOptions(options)) {
    switch (option.name) {
      case 'allowDiskUse':
        calls.push('allow_disk_use(true)')
        break
      case 'bypassDocumentValidation':
        calls.push('bypass_document_validation(true)')
        break
      case 'collation':
        // `Collation` has no constructor from a document: deserialize it.
        driverUses.add('Collation')
        converter.bson.add('from_document')
        declare('collation: Collation', 'from_document(doc! {', option.value, ')?')
        calls.push('collation(collation)')
        break
      case 'hint':
        driverUses.add('Hint')
        if (typeof option.value === 'string') {
          optionLines.push(
            `${indent}let hint = Hint::Name(${rustString(option.value)}.to_string());`
          )
        } else {
          declare('hint', 'Hint::Keys(doc! {', option.value, ')')
        }
        calls.push('hint(hint)')
        break
      case 'let':
        declare('variables', 'doc! {', option.value)
        calls.push('let_vars(variables)')
        break
    }
  }
  const cursorHead = `${indent}let mut cursor = `
  const cursor =
    calls.length === 0
      ? 'collection.aggregate(pipeline).await?'
      : printChain('collection', ['aggregate(pipeline)', ...calls, 'await?'], {
          ...chainStyle,
          column: cursorHead.length + 1
        })
  const uses = [...driverUses].sort()
  const driverUse: string[] = []
  if (uses.length === 1) driverUse.push(`use mongodb::options::${uses[0] ?? ''};`)
  else if (uses.length > 1) driverUse.push(`use mongodb::options::{${uses.join(', ')}};`)

  return [
    bsonUse([...converter.bson]),
    ...driverUse,
    'use mongodb::Client;',
    '',
    '#[tokio::main]',
    'async fn main() -> mongodb::error::Result<()> {',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}let client = Client::with_uri_str("mongodb://localhost:27017").await?;`,
    `${collectionHead}${collection};`,
    '',
    `${indent}${declaration} = ${pipeline};`,
    ...optionLines,
    '',
    `${cursorHead}${cursor};`,
    `${indent}while cursor.advance().await? {`,
    `${indent}${indent}println!("{}", cursor.deserialize_current()?);`,
    `${indent}}`,
    `${indent}Ok(())`,
    '}',
    ''
  ].join('\n')
}
