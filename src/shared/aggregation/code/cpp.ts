/**
 * Aggregation Query Code for C++ with mongocxx: a `mongocxx::pipeline` built with one
 * `append_stage(make_document(…))` per stage, run with `collection.aggregate(pipeline)`.
 * Values keep their BSON type like the find generator (`src/shared/query/code/cpp.ts`).
 */
import { commentText, cString, printNode } from '../../query/code/common'
import { CppConverter, STYLE } from '../../query/code/cpp'
import type { AggregateCodeComments, CodeTarget, ParsedCodeStage } from './common'
import { invalidStageText } from './print'

export function buildAggregateCppCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments
): string {
  const converter = new CppConverter()
  const indent = ' '.repeat(STYLE.indent)
  const body: string[] = [`${indent}mongocxx::pipeline pipeline{};`]
  for (const stage of stages) {
    if (stage.state === 'invalid') {
      body.push(`${indent}// ${invalidStageText(stage, comments)}`)
      continue
    }
    const node = converter.document(stage.value, 0)
    const head = `${indent}pipeline.append_stage(`
    const statement = `${head}${printNode(node, STYLE, 1, head.length)});`
    // Declarations (binary bytes) go right before the statement that uses them.
    body.push(...converter.declarations.map((line) => indent + line))
    converter.declarations.length = 0
    body.push(statement)
  }

  const headers = [...converter.headers]
  if (converter.array) headers.push('bsoncxx/builder/basic/array.hpp')
  headers.push(
    'bsoncxx/builder/basic/kvp.hpp',
    'bsoncxx/json.hpp',
    'mongocxx/client.hpp',
    'mongocxx/instance.hpp',
    'mongocxx/pipeline.hpp',
    'mongocxx/uri.hpp'
  )
  const std = ['iostream', ...headers.filter((name) => !name.includes('/'))].sort()
  const libraries = headers.filter((name) => name.includes('/')).sort()
  const usings = ['kvp', ...(converter.array ? ['make_array'] : []), 'make_document']
  const two = indent.repeat(2)

  return [
    ...std.map((name) => `#include <${name}>`),
    '',
    ...libraries.map((name) => `#include <${name}>`),
    '',
    ...usings.map((name) => `using bsoncxx::builder::basic::${name};`),
    '',
    'int main() {',
    `${indent}mongocxx::instance instance{};`,
    '',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}mongocxx::client client{mongocxx::uri{"mongodb://localhost:27017"}};`,
    `${indent}auto collection = client[${cString(target.database)}][${cString(target.collection)}];`,
    '',
    ...body,
    '',
    `${indent}for (auto&& document : collection.aggregate(pipeline)) {`,
    `${two}std::cout << bsoncxx::to_json(document) << std::endl;`,
    `${indent}}`,
    '}',
    ''
  ].join('\n')
}
