import {
  Binary,
  BSONRegExp,
  Code,
  DBRef,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID
} from 'bson'
import { describe, expect, it } from 'vitest'
import { fromIpc, toIpc, type EjsonPayload } from './bson-serialize'

/** Simulates the IPC boundary: only plain JSON survives. */
function overTheWire(payload: EjsonPayload): EjsonPayload {
  return JSON.parse(JSON.stringify(payload)) as EjsonPayload
}

function roundTrip<T>(value: unknown): T {
  return fromIpc<T>(overTheWire(toIpc(value)))
}

describe('toIpc', () => {
  it('produces plain JSON in canonical form', () => {
    const payload = toIpc({
      i: new Int32(1),
      d: new Double(1),
      l: Long.fromNumber(1),
      date: new Date(0)
    })
    expect(payload).toEqual({
      i: { $numberInt: '1' },
      d: { $numberDouble: '1.0' },
      l: { $numberLong: '1' },
      date: { $date: { $numberLong: '0' } }
    })
    expect(overTheWire(payload)).toEqual(payload)
  })

  it('maps plain JS numbers to Int32 or Double and undefined to null', () => {
    expect(toIpc({ a: 1, b: 1.5, c: undefined })).toEqual({
      a: { $numberInt: '1' },
      b: { $numberDouble: '1.5' },
      c: null
    })
  })
})

describe('fromIpc round trip', () => {
  it('keeps ObjectId', () => {
    const id = new ObjectId()
    const out = roundTrip<{ _id: ObjectId }>({ _id: id })
    expect(out._id).toBeInstanceOf(ObjectId)
    expect(out._id.equals(id)).toBe(true)
  })

  it('keeps Date with millisecond precision', () => {
    const date = new Date('2024-02-29T12:34:56.789Z')
    const out = roundTrip<{ d: Date }>({ d: date })
    expect(out.d).toBeInstanceOf(Date)
    expect(out.d.getTime()).toBe(date.getTime())
  })

  it('keeps dates outside the ISO range', () => {
    const date = new Date(-62198755200000) // year -0001
    expect(roundTrip<{ d: Date }>({ d: date }).d.getTime()).toBe(date.getTime())
  })

  it('keeps Long beyond Number.MAX_SAFE_INTEGER', () => {
    const big = Long.fromString('9223372036854775807')
    const out = roundTrip<{ n: Long }>({ n: big })
    expect(out.n).toBeInstanceOf(Long)
    expect(out.n.toString()).toBe('9223372036854775807')
  })

  it('maps bigint to Long', () => {
    const out = roundTrip<{ n: Long }>({ n: 9007199254740993n })
    expect(out.n).toBeInstanceOf(Long)
    expect(out.n.toString()).toBe('9007199254740993')
  })

  it('keeps Decimal128 with its exact representation', () => {
    const out = roundTrip<{ n: Decimal128 }>({ n: Decimal128.fromString('1.10') })
    expect(out.n).toBeInstanceOf(Decimal128)
    expect(out.n.toString()).toBe('1.10')
  })

  it('keeps Int32, Double and Long distinct', () => {
    const out = roundTrip<{ i: Int32; d: Double; l: Long }>({
      i: new Int32(1),
      d: new Double(1),
      l: Long.fromNumber(1)
    })
    expect(out.i).toBeInstanceOf(Int32)
    expect(out.d).toBeInstanceOf(Double)
    expect(out.l).toBeInstanceOf(Long)
    expect(out.i.value).toBe(1)
    expect(out.d.value).toBe(1)
    expect(out.l.toNumber()).toBe(1)
  })

  it('keeps special Double values', () => {
    const out = roundTrip<{ a: Double; b: Double; c: Double; z: Double }>({
      a: new Double(Number.NaN),
      b: new Double(Number.POSITIVE_INFINITY),
      c: new Double(Number.NEGATIVE_INFINITY),
      z: new Double(-0)
    })
    expect(Number.isNaN(out.a.value)).toBe(true)
    expect(out.b.value).toBe(Number.POSITIVE_INFINITY)
    expect(out.c.value).toBe(Number.NEGATIVE_INFINITY)
    expect(Object.is(out.z.value, -0)).toBe(true)
  })

  it('keeps Binary with its subtype', () => {
    const bin = new Binary(Uint8Array.from([0, 1, 2, 255]), Binary.SUBTYPE_USER_DEFINED)
    const out = roundTrip<{ b: Binary }>({ b: bin })
    expect(out.b).toBeInstanceOf(Binary)
    expect(out.b.sub_type).toBe(Binary.SUBTYPE_USER_DEFINED)
    expect(Array.from(out.b.buffer)).toEqual([0, 1, 2, 255])
  })

  it('keeps UUID', () => {
    const uuid = new UUID()
    const out = roundTrip<{ u: UUID }>({ u: uuid })
    expect(out.u).toBeInstanceOf(UUID)
    expect(out.u.toHexString()).toBe(uuid.toHexString())
  })

  it('keeps Timestamp', () => {
    const out = roundTrip<{ t: Timestamp }>({ t: new Timestamp({ t: 1700000000, i: 7 }) })
    expect(out.t).toBeInstanceOf(Timestamp)
    expect(out.t.t).toBe(1700000000)
    expect(out.t.i).toBe(7)
  })

  it('keeps MinKey and MaxKey', () => {
    const out = roundTrip<{ min: MinKey; max: MaxKey }>({ min: new MinKey(), max: new MaxKey() })
    expect(out.min).toBeInstanceOf(MinKey)
    expect(out.max).toBeInstanceOf(MaxKey)
  })

  it('keeps BSONRegExp and converts RegExp to BSONRegExp', () => {
    const out = roundTrip<{ a: BSONRegExp; b: BSONRegExp }>({
      a: new BSONRegExp('^a.*z$', 'im'),
      b: /foo\d+/i
    })
    expect(out.a).toBeInstanceOf(BSONRegExp)
    expect(out.a.pattern).toBe('^a.*z$')
    expect(out.a.options).toBe('im')
    expect(out.b).toBeInstanceOf(BSONRegExp)
    expect(out.b.pattern).toBe('foo\\d+')
    expect(out.b.options).toBe('i')
  })

  it('keeps Code and DBRef', () => {
    const id = new ObjectId()
    const out = roundTrip<{ c: Code; r: DBRef }>({
      c: new Code('function () { return 1 }'),
      r: new DBRef('users', id, 'app')
    })
    expect(out.c).toBeInstanceOf(Code)
    expect(out.c.code).toBe('function () { return 1 }')
    expect(out.r).toBeInstanceOf(DBRef)
    expect(out.r.collection).toBe('users')
    expect(out.r.db).toBe('app')
    expect(out.r.oid.equals(id)).toBe(true)
  })

  it('keeps nested documents and arrays', () => {
    const id = new ObjectId()
    const input = {
      _id: id,
      name: 'Ada',
      active: true,
      missing: null,
      tags: ['a', 'b'],
      profile: {
        born: new Date(0),
        scores: [new Int32(1), new Double(2.5), Long.fromString('3')],
        deep: { deeper: [{ x: new Decimal128('0.1') }, [new MinKey(), new MaxKey()]] }
      }
    }
    const out = roundTrip<typeof input>(input)
    expect(out._id.equals(id)).toBe(true)
    expect(out.name).toBe('Ada')
    expect(out.active).toBe(true)
    expect(out.missing).toBeNull()
    expect(out.tags).toEqual(['a', 'b'])
    expect(out.profile.born.getTime()).toBe(0)
    expect(out.profile.scores[0]).toBeInstanceOf(Int32)
    expect(out.profile.scores[1]).toBeInstanceOf(Double)
    expect(out.profile.scores[2]).toBeInstanceOf(Long)
    const deeper = out.profile.deep.deeper
    expect((deeper[0] as { x: Decimal128 }).x.toString()).toBe('0.1')
    const keys = deeper[1] as [MinKey, MaxKey]
    expect(keys[0]).toBeInstanceOf(MinKey)
    expect(keys[1]).toBeInstanceOf(MaxKey)
  })

  it('handles top-level arrays and scalars', () => {
    const arr = roundTrip<[Int32, string]>([new Int32(5), 'x'])
    expect(arr[0]).toBeInstanceOf(Int32)
    expect(arr[1]).toBe('x')
    expect(roundTrip<string>('hello')).toBe('hello')
    expect(roundTrip<null>(null)).toBeNull()
    expect(roundTrip<boolean>(false)).toBe(false)
  })

  it('preserves key order', () => {
    const out = roundTrip<Record<string, unknown>>({ z: 1, a: 2, m: 3 })
    expect(Object.keys(out)).toEqual(['z', 'a', 'm'])
  })
})
