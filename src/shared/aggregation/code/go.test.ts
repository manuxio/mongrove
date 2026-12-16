import { describe, expect, it } from 'vitest'
import { buildAggregateGoCode } from './go'
import {
  allOptions,
  comments,
  diskOnly,
  hintDocument,
  noOptions,
  simple,
  target,
  typed,
  withInvalid
} from './test-helpers'

describe('buildAggregateGoCode', () => {
  it('builds a mongo.Pipeline and runs it with Aggregate', () => {
    const program = buildAggregateGoCode(target, simple, comments)
    expect(program).toContain(
      [
        '\tpipeline := mongo.Pipeline{',
        '\t\t{{Key: "$match", Value: bson.D{{Key: "status", Value: "A"}}}},',
        '\t\t{',
        '\t\t\t{Key: "$group", Value: bson.D{',
        '\t\t\t\t{Key: "_id", Value: "$customer"},',
        '\t\t\t\t{Key: "total", Value: bson.D{{Key: "$sum", Value: "$amount"}}},',
        '\t\t\t}},',
        '\t\t},',
        '\t\t{{Key: "$limit", Value: 5}},',
        '\t}',
        '',
        '\tcursor, err := collection.Aggregate(ctx, pipeline)'
      ].join('\n')
    )
    expect(program).toContain('\t// Replace with your connection string.')
    expect(program).toContain('\tcollection := client.Database("shop").Collection("orders")')
    expect(program).not.toContain('func must')
    expect(program).not.toContain('"time"')
  })

  it('keeps BSON types and imports what they need', () => {
    const program = buildAggregateGoCode(target, typed, comments)
    expect(program).toContain('\t"time"\n')
    expect(program).toContain(
      '{Key: "_id", Value: must(bson.ObjectIDFromHex("5f1d7f3e9b1e8b3a2c4d5e6f"))}'
    )
    expect(program).toContain(
      '{Key: "$gte", Value: bson.NewDateTimeFromTime(time.Date(2024, time.January, 2, 3, 4, 5, 0, time.UTC))}'
    )
    expect(program).toContain('{Key: "big", Value: int64(9007199254740993)}')
    expect(program).toContain('{Key: "price", Value: must(bson.ParseDecimal128("1.5"))}')
    expect(program).toContain('func must[T any](value T, err error) T {')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateGoCode(target, withInvalid, comments)).toContain(
      [
        '\tpipeline := mongo.Pipeline{',
        '\t\t{{Key: "$match", Value: bson.D{{Key: "status", Value: "A"}}}},',
        '\t\t// Stage 2 ($group) has a syntax error.',
        '\t\t{{Key: "$limit", Value: 5}},',
        '\t}'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregateGoCode(target, [], comments)).toContain('\tpipeline := mongo.Pipeline{}\n')
  })

  describe('options', () => {
    const plain = buildAggregateGoCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateGoCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateGoCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      expect(buildAggregateGoCode(target, simple, comments, diskOnly)).toContain(
        [
          '\topts := options.Aggregate().SetAllowDiskUse(true)',
          '',
          '\tcursor, err := collection.Aggregate(ctx, pipeline, opts)'
        ].join('\n')
      )
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregateGoCode(target, simple, comments, allOptions)
      expect(program).toContain('\t"time"\n')
      expect(program).toContain(
        [
          '\tcollation := &options.Collation{Locale: "en", Strength: 2}',
          '\tvariables := bson.D{',
          '\t\t{Key: "since", Value: bson.NewDateTimeFromTime(time.Date(2024, time.January, 2, 3, 4, 5, 0, time.UTC))},',
          '\t}',
          '\topts := options.Aggregate().',
          '\t\tSetAllowDiskUse(true).',
          '\t\tSetCollation(collation).',
          '\t\tSetHint("status_1").',
          '\t\tSetLet(variables).',
          '\t\tSetBypassDocumentValidation(true)'
        ].join('\n')
      )
    })

    it('writes a key-pattern hint as a bson.D', () => {
      const program = buildAggregateGoCode(target, simple, comments, hintDocument)
      expect(program).toContain(
        '\thint := bson.D{{Key: "status", Value: 1}, {Key: "at", Value: -1}}'
      )
      expect(program).toContain('\t\tSetHint(hint).\n')
    })
  })
})
