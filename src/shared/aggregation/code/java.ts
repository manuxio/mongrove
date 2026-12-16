/**
 * Aggregation Query Code for Java with the synchronous driver: the pipeline as a
 * `List<Document>` (`Arrays.asList(…)`), run with `collection.aggregate(pipeline)`. Values keep
 * their BSON type like the find generator (`src/shared/query/code/java.ts`).
 */
import { commentText, printChain } from '../../query/code/common'
import { IMPORTS, INDENT, JavaConverter, javaString, MAX_WIDTH, print } from '../../query/code/java'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { printStageList } from './print'

export function buildAggregateJavaCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
): string {
  const converter = new JavaConverter()
  const one = ' '.repeat(INDENT)
  const two = one.repeat(2)
  const level = one.repeat(3)

  const pipeline = printStageList(
    stages,
    comments,
    {
      open: 'Arrays.asList(',
      close: ')',
      indent: level,
      step: two,
      comment: '//',
      trailingComma: false
    },
    (value, inner) => print(converter.document(value, 0), inner.length, inner.length)
  )
  const declaration = stages.length === 0 ? 'Arrays.asList()' : pipeline

  const imports = [
    ...new Set([
      'com.mongodb.client.AggregateIterable',
      'com.mongodb.client.MongoClient',
      'com.mongodb.client.MongoClients',
      'com.mongodb.client.MongoCollection',
      'java.util.Arrays',
      'java.util.List',
      'org.bson.Document',
      ...[...converter.imports].map((name) => IMPORTS[name] ?? name)
    ])
  ].sort()
  const collectionHead = `${level}MongoCollection<Document> collection = `
  const collection = printChain(
    'client',
    [
      `getDatabase(${javaString(target.database)})`,
      `getCollection(${javaString(target.collection)})`
    ],
    { column: collectionHead.length + 1, maxWidth: MAX_WIDTH, continuation: level + two }
  )

  return [
    ...imports.map((name) => `import ${name};`),
    '',
    'public class Main {',
    `${one}public static void main(String[] args) {`,
    `${two}// ${commentText(comments.connectionString)}`,
    `${two}try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {`,
    `${collectionHead}${collection};`,
    '',
    `${level}List<Document> pipeline = ${declaration};`,
    '',
    `${level}AggregateIterable<Document> documents = collection.aggregate(pipeline);`,
    `${level}for (Document document : documents) {`,
    `${level}${one}System.out.println(document.toJson());`,
    `${level}}`,
    `${two}}`,
    `${one}}`,
    '}',
    ''
  ].join('\n')
}
