/**
 * Aggregation Query Code for Rust with the official `mongodb` crate 3.x: the pipeline as a
 * `Vec<Document>` of `doc!` stages, run with `collection.aggregate(pipeline).await?`. Values
 * keep their BSON type like the find generator (`src/shared/query/code/rust.ts`).
 */
import { commentText, printChain, printNode } from '../../query/code/common'
import { bsonUse, RustConverter, rustString, STYLE } from '../../query/code/rust'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregateRustCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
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

  return [
    bsonUse([...converter.bson]),
    'use mongodb::Client;',
    '',
    '#[tokio::main]',
    'async fn main() -> mongodb::error::Result<()> {',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}let client = Client::with_uri_str("mongodb://localhost:27017").await?;`,
    `${collectionHead}${collection};`,
    '',
    `${indent}${declaration} = ${pipeline};`,
    '',
    `${indent}let mut cursor = collection.aggregate(pipeline).await?;`,
    `${indent}while cursor.advance().await? {`,
    `${indent}${indent}println!("{}", cursor.deserialize_current()?);`,
    `${indent}}`,
    `${indent}Ok(())`,
    '}',
    ''
  ].join('\n')
}
