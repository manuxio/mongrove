/**
 * Reads a numeric value returned by the server, whatever its representation: JS number,
 * bigint, or a BSON wrapper (Int32, Double, Long, Decimal128). Recognises wrappers by
 * `_bsontype` because the driver and this module may load different copies of `bson`.
 * Returns undefined when the value is not a finite number.
 */
export function bsonToNumber(value: unknown): number | undefined {
  let n: number | undefined
  if (typeof value === 'number') n = value
  else if (typeof value === 'bigint') n = Number(value)
  else if (typeof value === 'object' && value !== null) {
    const bson = value as { _bsontype?: unknown; value?: unknown; toNumber?: () => number }
    switch (bson._bsontype) {
      case 'Int32':
      case 'Double':
        n = typeof bson.value === 'number' ? bson.value : undefined
        break
      case 'Long':
        n = typeof bson.toNumber === 'function' ? bson.toNumber() : undefined
        break
      case 'Decimal128':
        n = Number((value as { toString(): string }).toString())
        break
      default:
        n = undefined
    }
  }
  return n !== undefined && Number.isFinite(n) ? n : undefined
}
