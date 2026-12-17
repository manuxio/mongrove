/**
 * Counting distinct values with bounded memory (features/schema-analysis.md, "Cardinality"):
 * exact up to `EXACT_LIMIT` distinct values (a set of 53-bit hashes), then a HyperLogLog
 * sketch of 2^11 registers (about 2 % standard error). Values are never kept, only hashes.
 */

/** Distinct values counted exactly before switching to the estimate. */
export const EXACT_LIMIT = 1024
const PRECISION = 11
const REGISTERS = 1 << PRECISION
/** Bits of the 53-bit hash left for the rank once the register index is taken. */
const RANK_BITS = 53 - PRECISION

/**
 * A 53-bit hash of a string (cyrb53, public domain): two 32-bit lanes mixed together.
 * Not cryptographic; good enough spread for counting.
 */
export function hash53(text: string): number {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/** Position of the first 1 bit in the `RANK_BITS` high bits of a hash (1-based). */
function rankOf(hash: number): number {
  const w = Math.floor(hash / REGISTERS)
  const hiBits = RANK_BITS - 32
  const hi = Math.floor(w / 4294967296)
  if (hi > 0) return Math.clz32(hi) - (32 - hiBits) + 1
  return hiBits + Math.clz32(w >>> 0) + 1
}

export class DistinctCounter {
  private exact: Set<number> | null = new Set()
  private registers: Uint8Array | null = null

  add(key: string): void {
    const hash = hash53(key)
    if (this.exact) {
      this.exact.add(hash)
      if (this.exact.size > EXACT_LIMIT) this.toSketch()
      return
    }
    this.addToSketch(hash)
  }

  /** True once the count is an estimate. */
  get estimated(): boolean {
    return this.exact === null
  }

  count(): number {
    if (this.exact) return this.exact.size
    const registers = this.registers as Uint8Array
    let sum = 0
    let zeros = 0
    for (const value of registers) {
      sum += 2 ** -value
      if (value === 0) zeros += 1
    }
    const m = REGISTERS
    const alpha = 0.7213 / (1 + 1.079 / m)
    let estimate = (alpha * m * m) / sum
    // Small cardinalities: linear counting is more accurate.
    if (estimate <= 2.5 * m && zeros > 0) estimate = m * Math.log(m / zeros)
    return Math.round(estimate)
  }

  private toSketch(): void {
    this.registers = new Uint8Array(REGISTERS)
    for (const hash of this.exact ?? []) this.addToSketch(hash)
    this.exact = null
  }

  private addToSketch(hash: number): void {
    const registers = this.registers as Uint8Array
    const index = hash % REGISTERS
    const rank = rankOf(hash)
    if (rank > (registers[index] ?? 0)) registers[index] = rank
  }
}
