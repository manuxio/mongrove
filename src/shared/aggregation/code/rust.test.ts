import { describe, expect, it } from 'vitest'
import { buildAggregateRustCode } from './rust'
import { comments, invalid, simple, target, typed, withInvalid } from './test-helpers'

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
})
