/**
 * Aggregation Query Code for Java with the synchronous driver: the pipeline as a
 * `List<Document>` (`Arrays.asList(…)`), run with `collection.aggregate(pipeline)`. Values keep
 * their BSON type like the find generator (`src/shared/query/code/java.ts`).
 */
import { commentText, printChain } from '../../query/code/common'
import { IMPORTS, INDENT, JavaConverter, javaString, MAX_WIDTH, print } from '../../query/code/java'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

/**
 * `Collation.Builder` setters by collation field; enum-typed ones wrap the value in the enum's
 * factory (imported from `com.mongodb.client.model`). Unknown fields have no setter.
 */
const COLLATION_SETTERS: Record<string, { method: string; factory?: string }> = {
  locale: { method: 'locale' },
  caseLevel: { method: 'caseLevel' },
  caseFirst: { method: 'collationCaseFirst', factory: 'CollationCaseFirst.fromString' },
  strength: { method: 'collationStrength', factory: 'CollationStrength.fromInt' },
  numericOrdering: { method: 'numericOrdering' },
  alternate: { method: 'collationAlternate', factory: 'CollationAlternate.fromString' },
  maxVariable: { method: 'collationMaxVariable', factory: 'CollationMaxVariable.fromString' },
  normalization: { method: 'normalization' },
  backwards: { method: 'backwards' }
}

const MODEL = 'com.mongodb.client.model'

/** `Collation.builder().locale("en")….build()` calls for a collation document. */
function collationCalls(
  value: Record<string, unknown>,
  converter: JavaConverter,
  imports: Set<string>
): string[] {
  const calls: string[] = []
  for (const [key, item] of Object.entries(value)) {
    const setter = COLLATION_SETTERS[key]
    if (setter === undefined) continue
    const text = print(converter.convert(item, 1), 0, -Infinity)
    if (setter.factory === undefined) {
      calls.push(`${setter.method}(${text})`)
    } else {
      imports.add(`${MODEL}.${setter.factory.split('.')[0] ?? ''}`)
      calls.push(`${setter.method}(${setter.factory}(${text}))`)
    }
  }
  return [...calls, 'build()']
}

export function buildAggregateJavaCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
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

  // Options are calls on the AggregateIterable; documents are declared first.
  const optionImports = new Set<string>()
  const optionLines: string[] = []
  const calls: string[] = []
  const chainStyle = { maxWidth: MAX_WIDTH, continuation: level + two }
  const declare = (type: string, name: string, value: Record<string, unknown>): void => {
    const head = `${level}${type} ${name} = `
    optionLines.push(`${head}${print(converter.document(value, 0), level.length, head.length)};`)
  }
  for (const option of aggregateCodeOptions(options)) {
    switch (option.name) {
      case 'allowDiskUse':
      case 'bypassDocumentValidation':
        calls.push(`${option.name}(true)`)
        break
      case 'collation': {
        optionImports.add(`${MODEL}.Collation`)
        const head = `${level}Collation collation = `
        const builder = collationCalls(option.value, converter, optionImports)
        const chain = printChain('Collation.builder()', builder, {
          ...chainStyle,
          column: head.length + 1
        })
        optionLines.push(`${head}${chain};`)
        calls.push('collation(collation)')
        break
      }
      case 'hint':
        if (typeof option.value === 'string') {
          calls.push(`hintString(${javaString(option.value)})`)
        } else {
          declare('Document', 'hint', option.value)
          calls.push('hint(hint)')
        }
        break
      case 'let':
        declare('Document', 'variables', option.value)
        calls.push('let(variables)')
        break
    }
  }
  const documentsHead = `${level}AggregateIterable<Document> documents = `
  const documents = printChain('collection.aggregate(pipeline)', calls, {
    ...chainStyle,
    column: documentsHead.length + 1
  })

  const imports = [
    ...new Set([
      ...optionImports,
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
    ...optionLines,
    '',
    `${documentsHead}${documents};`,
    `${level}for (Document document : documents) {`,
    `${level}${one}System.out.println(document.toJson());`,
    `${level}}`,
    `${two}}`,
    `${one}}`,
    '}',
    ''
  ].join('\n')
}
