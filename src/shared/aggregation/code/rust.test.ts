import { describe, expect, it } from 'vitest'
import { buildAggregateRustCode } from './rust'
import {
  allOptions,
  comments,
  diskOnly,
  hintDocument,
  invalid,
  noOptions,
  simple,
  target,
  typed,
  withInvalid
} from './test-helpers'

describe('buildAggregateRustCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregateRustCode(target, simple, comments)).toBe(
      [
        'use mongodb::bson::{doc, Document};',
        'use mongodb::Client;',
        '',
        '#[tokio::main]',
        'async fn main() -> mongodb::error::Result<()> {',
        '    // Replace with your connection string.',
        '    let client = Client::with_uri_str("mongodb://localhost:27017").await?;',
        '    let collection = client.database("shop").collection::<Document>("orders");',
        '',
        '    let pipeline = vec![',
        '        doc! { "$match": { "status": "A" } },',
        '        doc! {',
        '            "$group": { "_id": "$customer", "total": { "$sum": "$amount" } }',
        '        },',
        '        doc! { "$limit": 5 }',
        '    ];',
        '',
        '    let mut cursor = collection.aggregate(pipeline).await?;',
        '    while cursor.advance().await? {',
        '        println!("{}", cursor.deserialize_current()?);',
        '    }',
        '    Ok(())',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types and imports them', () => {
    const program = buildAggregateRustCode(target, typed, comments)
    expect(program).toContain(
      'use mongodb::bson::{doc, oid::ObjectId, DateTime, Decimal128, Document};'
    )
    expect(program).toContain('"_id": ObjectId::parse_str("5f1d7f3e9b1e8b3a2c4d5e6f").unwrap()')
    expect(program).toContain('"$gte": DateTime::from_millis(1704164645000)')
    expect(program).toContain('"big": 9007199254740993_i64')
    expect(program).toContain('"price": Decimal128::from_bytes([0x0f, ')
    expect(program).toContain('/* 1.5 */')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateRustCode(target, withInvalid, comments)).toContain(
      [
        '    let pipeline = vec![',
        '        doc! { "$match": { "status": "A" } },',
        '        // Stage 2 ($group) has a syntax error.',
        '        doc! { "$limit": 5 }',
        '    ];'
      ].join('\n')
    )
  })

  it('gives an empty pipeline its element type', () => {
    expect(buildAggregateRustCode(target, [], comments)).toContain(
      '    let pipeline: Vec<Document> = vec![];'
    )
    expect(buildAggregateRustCode(target, [invalid(1, '$match')], comments)).toContain(
      [
        '    let pipeline: Vec<Document> = vec![',
        '        // Stage 1 ($match) has a syntax error.',
        '    ];'
      ].join('\n')
    )
  })

  describe('options', () => {
    const plain = buildAggregateRustCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateRustCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateRustCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      const program = buildAggregateRustCode(target, simple, comments, diskOnly)
      expect(program).toContain(
        '    let mut cursor = collection.aggregate(pipeline).allow_disk_use(true).await?;'
      )
      expect(program).not.toContain('mongodb::options')
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregateRustCode(target, simple, comments, allOptions)
      expect(program).toContain(
        [
          'use mongodb::bson::{doc, from_document, DateTime, Document};',
          'use mongodb::options::{Collation, Hint};',
          'use mongodb::Client;'
        ].join('\n')
      )
      expect(program).toContain(
        [
          '    let collation: Collation = from_document(doc! {',
          '        "locale": "en",',
          '        "strength": 2',
          '    })?;',
          '    let hint = Hint::Name("status_1".to_string());',
          '    let variables = doc! {',
          '        "since": DateTime::from_millis(1704164645000) /* 2024-01-02T03:04:05.000Z */',
          '    };',
          '',
          '    let mut cursor = collection',
          '        .aggregate(pipeline)',
          '        .allow_disk_use(true)',
          '        .collation(collation)',
          '        .hint(hint)',
          '        .let_vars(variables)',
          '        .bypass_document_validation(true)',
          '        .await?;'
        ].join('\n')
      )
    })

    it('writes a key-pattern hint as Hint::Keys', () => {
      expect(buildAggregateRustCode(target, simple, comments, hintDocument)).toContain(
        '    let hint = Hint::Keys(doc! { "status": 1, "at": -1 });'
      )
    })
  })
})
