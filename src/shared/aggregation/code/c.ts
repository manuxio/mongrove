/**
 * Aggregation Query Code for C with libmongoc: the pipeline as
 * `BCON_NEW("pipeline", "[", …, "]")`, one stage document per line block, run with
 * `mongoc_collection_aggregate`. Values keep their BSON type like the find generator
 * (`src/shared/query/code/c.ts`); variables they need are declared before the pipeline.
 */
import { bconLines, CConverter, INDENT } from '../../query/code/c'
import { commentText, cString } from '../../query/code/common'
import type { ParsedAggregationOptions } from '../options'
import {
  aggregateCodeOptions,
  aggregateOptionsDocument,
  type AggregateCodeComments,
  type CodeTarget,
  type ParsedCodeStage
} from './common'
import { printStageList } from './print'

export function buildAggregateCCode(
  target: CodeTarget,
  stages: ParsedCodeStage[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  const converter = new CConverter()
  const two = INDENT.repeat(2)

  const list = printStageList(
    stages,
    comments,
    {
      open: '"pipeline", "[",',
      close: '"]"',
      indent: two,
      step: INDENT,
      comment: '//',
      trailingComma: true
    },
    (value, inner) => {
      const children = converter.document(value, 0)
      const lines = bconLines(
        [{ kind: 'nested', key: null, open: '"{"', close: '"}"', children }],
        inner
      )
      // The list adds the first indentation and the comma after the stage.
      return lines.join('\n').slice(inner.length).replace(/,$/, '')
    }
  )
  const pipeline =
    stages.length === 0
      ? `${INDENT}bson_t *pipeline = BCON_NEW("pipeline", "[", "]");`
      : `${INDENT}bson_t *pipeline = BCON_NEW(\n${two}${list});`

  // The options are the `opts` document of `mongoc_collection_aggregate`.
  const optionList = aggregateCodeOptions(options)
  const optionLines: string[] = []
  if (optionList.length > 0) {
    const nodes = converter.document(aggregateOptionsDocument(optionList), 0)
    const lines = bconLines(nodes, two)
    const last = lines.length - 1
    lines[last] = (lines[last] ?? '').replace(/,$/, ');')
    optionLines.push(`${INDENT}bson_t *opts = BCON_NEW(`, ...lines)
  }
  const opts = optionList.length > 0 ? 'opts' : 'NULL'

  const includes = [
    ...(converter.math ? ['#include <math.h>'] : []),
    '#include <stdio.h>',
    '',
    '#include <mongoc/mongoc.h>'
  ]
  const cleanup = [
    'mongoc_cursor_destroy(cursor);',
    ...(optionList.length > 0 ? ['bson_destroy(opts);'] : []),
    'bson_destroy(pipeline);',
    ...converter.cleanup,
    'mongoc_collection_destroy(collection);',
    'mongoc_client_destroy(client);',
    'mongoc_cleanup();'
  ]

  return [
    ...includes,
    '',
    'int main(void)',
    '{',
    `${INDENT}mongoc_init();`,
    '',
    `${INDENT}// ${commentText(comments.connectionString)}`,
    `${INDENT}mongoc_client_t *client = mongoc_client_new("mongodb://localhost:27017");`,
    `${INDENT}mongoc_collection_t *collection =`,
    `${two}mongoc_client_get_collection(client, ${cString(target.database)}, ${cString(target.collection)});`,
    '',
    ...converter.declarations.map((line) => INDENT + line),
    pipeline,
    ...optionLines,
    '',
    `${INDENT}mongoc_cursor_t *cursor =`,
    `${two}mongoc_collection_aggregate(collection, MONGOC_QUERY_NONE, pipeline, ${opts}, NULL);`,
    `${INDENT}const bson_t *document;`,
    `${INDENT}while (mongoc_cursor_next(cursor, &document)) {`,
    `${two}char *json = bson_as_relaxed_extended_json(document, NULL);`,
    `${two}printf("%s\\n", json);`,
    `${two}bson_free(json);`,
    `${INDENT}}`,
    '',
    `${INDENT}bson_error_t error;`,
    `${INDENT}if (mongoc_cursor_error(cursor, &error)) {`,
    `${two}fprintf(stderr, "%s\\n", error.message);`,
    `${INDENT}}`,
    '',
    ...cleanup.map((line) => INDENT + line),
    `${INDENT}return 0;`,
    '}',
    ''
  ].join('\n')
}
