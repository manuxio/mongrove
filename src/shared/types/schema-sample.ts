/**
 * Field names sampled from a collection, for autocompletion in the query fields
 * (features/field-autocompletion.md). Only paths, BSON type names and counts: never values.
 */
import type { CollectionRef } from './explorer'

/** Default and maximum number of documents read with `$sample`. */
export const SCHEMA_SAMPLE_DEFAULT_SIZE = 500
export const SCHEMA_SAMPLE_MAX_SIZE = 1000

export interface SchemaSampleRequest extends CollectionRef {
  /** Documents to sample (1–1000, default 500). */
  sampleSize?: number
}

/**
 * BSON type name, as the `$type` operator spells it (`string`, `int`, `long`, `double`,
 * `decimal`, `objectId`, `date`, `bool`, `null`, `object`, `array`, `binData`, `regex`,
 * `timestamp`, `javascript`, `symbol`, `minKey`, `maxKey`, `undefined`). Never translated.
 */
export type BsonTypeName = string

export interface SampledFieldType {
  type: BsonTypeName
  /** Number of values of this type seen in the sample. */
  count: number
}

export interface SampledField {
  /** Dotted path; array elements are walked through (`items.sku`), without indexes. */
  path: string
  /** Number of sampled documents that contain the path. */
  count: number
  /** Types seen, most frequent first. */
  types: SampledFieldType[]
}

export interface SchemaSample {
  /** Number of documents actually sampled. */
  sampled: number
  /** Field paths sorted by path. */
  fields: SampledField[]
  /** True when the path limit was reached and some paths were left out. */
  truncated: boolean
}
