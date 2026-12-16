import { describe, expect, it } from 'vitest'
import { buildAggregateJavaCode } from './java'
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

describe('buildAggregateJavaCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregateJavaCode(target, simple, comments)).toBe(
      [
        'import com.mongodb.client.AggregateIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import java.util.Arrays;',
        'import java.util.List;',
        'import org.bson.Document;',
        '',
        'public class Main {',
        '    public static void main(String[] args) {',
        '        // Replace with your connection string.',
        '        try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {',
        '            MongoCollection<Document> collection = client',
        '                    .getDatabase("shop")',
        '                    .getCollection("orders");',
        '',
        '            List<Document> pipeline = Arrays.asList(',
        '                    new Document("$match", new Document("status", "A")),',
        '                    new Document("$group", new Document("_id", "$customer")',
        '                                    .append("total", new Document("$sum", "$amount"))),',
        '                    new Document("$limit", 5)',
        '            );',
        '',
        '            AggregateIterable<Document> documents = collection.aggregate(pipeline);',
        '            for (Document document : documents) {',
        '                System.out.println(document.toJson());',
        '            }',
        '        }',
        '    }',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types and imports their classes', () => {
    const program = buildAggregateJavaCode(target, typed, comments)
    for (const name of [
      'java.time.Instant',
      'java.util.Date',
      'org.bson.types.Decimal128',
      'org.bson.types.ObjectId'
    ]) {
      expect(program).toContain(`import ${name};`)
    }
    expect(program).toContain('new Document("_id", new ObjectId("5f1d7f3e9b1e8b3a2c4d5e6f"))')
    expect(program).toContain(
      '.append("at", new Document("$gte", Date.from(Instant.parse("2024-01-02T03:04:05.000Z"))))'
    )
    expect(program).toContain('.append("big", 9007199254740993L)')
    expect(program).toContain('.append("price", Decimal128.parse("1.5"))')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateJavaCode(target, withInvalid, comments)).toContain(
      [
        '            List<Document> pipeline = Arrays.asList(',
        '                    new Document("$match", new Document("status", "A")),',
        '                    // Stage 2 ($group) has a syntax error.',
        '                    new Document("$limit", 5)',
        '            );'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregateJavaCode(target, [], comments)).toContain(
      '            List<Document> pipeline = Arrays.asList();'
    )
  })

  describe('options', () => {
    const plain = buildAggregateJavaCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateJavaCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateJavaCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      const program = buildAggregateJavaCode(target, simple, comments, diskOnly)
      expect(program).toContain(
        [
          '            AggregateIterable<Document> documents = collection.aggregate(pipeline)',
          '                    .allowDiskUse(true);'
        ].join('\n')
      )
      expect(program).not.toContain('com.mongodb.client.model')
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregateJavaCode(target, simple, comments, allOptions)
      for (const name of [
        'com.mongodb.client.model.Collation',
        'com.mongodb.client.model.CollationStrength',
        'java.time.Instant',
        'java.util.Date'
      ]) {
        expect(program).toContain(`import ${name};`)
      }
      expect(program).toContain(
        [
          '            Collation collation = Collation.builder()',
          '                    .locale("en")',
          '                    .collationStrength(CollationStrength.fromInt(2))',
          '                    .build();',
          '            Document variables = new Document("since", Date.from(Instant.parse("2024-01-02T03:04:05.000Z")));',
          '',
          '            AggregateIterable<Document> documents = collection.aggregate(pipeline)',
          '                    .allowDiskUse(true)',
          '                    .collation(collation)',
          '                    .hintString("status_1")',
          '                    .let(variables)',
          '                    .bypassDocumentValidation(true);'
        ].join('\n')
      )
    })

    it('writes a key-pattern hint as a Document', () => {
      const program = buildAggregateJavaCode(target, simple, comments, hintDocument)
      expect(program).toContain(
        '            Document hint = new Document("status", 1).append("at", -1);'
      )
      expect(program).toContain('                    .hint(hint)\n')
    })

    it('maps the enum-typed collation fields to their builder setters', () => {
      const program = buildAggregateJavaCode(target, simple, comments, {
        allowDiskUse: false,
        bypassDocumentValidation: false,
        collation: { locale: 'fr', caseFirst: 'upper', alternate: 'shifted', backwards: true }
      })
      expect(program).toContain('import com.mongodb.client.model.CollationAlternate;')
      expect(program).toContain('import com.mongodb.client.model.CollationCaseFirst;')
      expect(program).toContain(
        [
          '            Collation collation = Collation.builder()',
          '                    .locale("fr")',
          '                    .collationCaseFirst(CollationCaseFirst.fromString("upper"))',
          '                    .collationAlternate(CollationAlternate.fromString("shifted"))',
          '                    .backwards(true)',
          '                    .build();'
        ].join('\n')
      )
    })
  })
})
