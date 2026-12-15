import { Decimal128, Int32, Long, ObjectId } from 'bson'
import { afterEach, describe, expect, it } from 'vitest'
import { clearInternalCopy, lastCopy, rememberCopy, valuesForText } from './internal-clipboard'

describe('internal clipboard', () => {
  afterEach(() => clearInternalCopy())

  it('is empty at first', () => {
    expect(lastCopy()).toBeNull()
    expect(valuesForText('anything')).toBeNull()
  })

  it('keeps the exact BSON types of the copied values', () => {
    const id = new ObjectId()
    const document = {
      _id: id,
      n: new Int32(5),
      l: Long.fromNumber(7),
      d: Decimal128.fromString('1.5')
    }
    rememberCopy('the text', [document])
    const values = valuesForText('the text')
    expect(values).toHaveLength(1)
    const copied = values?.[0] as Record<string, unknown>
    expect(copied['_id']).toBeInstanceOf(ObjectId)
    expect((copied['_id'] as ObjectId).equals(id)).toBe(true)
    expect(copied['n']).toBeInstanceOf(Int32)
    expect(copied['l']).toBeInstanceOf(Long)
    expect(copied['d']).toBeInstanceOf(Decimal128)
  })

  it('stores the values as canonical EJSON', () => {
    rememberCopy('x', [new Int32(1)])
    expect(lastCopy()?.values).toEqual([{ $numberInt: '1' }])
  })

  it('returns nothing once the clipboard text changed', () => {
    rememberCopy('first', [1])
    expect(valuesForText('second')).toBeNull()
  })

  it('ignores line-ending changes', () => {
    rememberCopy('a\nb', [new Int32(1)])
    expect(valuesForText('a\r\nb')).toHaveLength(1)
  })

  it('replaces the previous copy', () => {
    rememberCopy('one', [new Int32(1)])
    rememberCopy('two', [new Int32(2)])
    expect(valuesForText('one')).toBeNull()
    expect(valuesForText('two')).toEqual([new Int32(2)])
  })
})
