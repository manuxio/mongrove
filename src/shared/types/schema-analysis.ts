/**
 * Schema analysis of a collection (features/schema-analysis.md): a random sample read with
 * `$sample`, summarised per field path. Values that come from documents (min / max) travel as
 * canonical EJSON; histograms, lengths and counts are measurements and travel as numbers.
 */
import type { EjsonPayload } from '../bson-serialize'
import type { ReadPreferenceMode } from './connection'
import type { CollectionRef } from './explorer'
import type { BsonTypeName } from './schema-sample'

/** Default, smallest and largest sample size. */
export const SCHEMA_ANALYSIS_DEFAULT_SIZE = 1_000
export const SCHEMA_ANALYSIS_MIN_SIZE = 1
export const SCHEMA_ANALYSIS_MAX_SIZE = 100_000
/** Longest filter text accepted. */
export const SCHEMA_ANALYSIS_MAX_FILTER_LENGTH = 100_000
/** Most frequent string values reported per field. */
export const SCHEMA_TOP_VALUES = 10
/** Values kept per field for a histogram; beyond that a random subset is kept. */
export const SCHEMA_HISTOGRAM_VALUES = 10_000
/** Bars of a histogram. */
export const SCHEMA_HISTOGRAM_BINS = 20
/** Longest string value reported in the top values (longer ones are cut, `truncated`). */
export const SCHEMA_TOP_VALUE_LENGTH = 200

/**
 * Starts an analysis (`schema:analyze`). Progress with `schema:analysisProgress`, stop with
 * `schema:cancelAnalysis`, both with the same operation id.
 */
export interface SchemaAnalysisRequest extends CollectionRef {
  /** Chosen by the renderer; unique among running operations. */
  operationId: string
  /** Documents to sample (SCHEMA_ANALYSIS_MIN_SIZE … SCHEMA_ANALYSIS_MAX_SIZE). */
  sampleSize: number
  /** Optional filter in shell syntax (parsed in main, never evaluated); '' = every document. */
  filter?: string
  readPreference?: ReadPreferenceMode
  /** ms; 0 = no limit. Absent: the connection's, then the Settings default. */
  maxTimeMS?: number
}

/** `schema:analysisProgress` and `schema:cancelAnalysis`. */
export interface SchemaOperationRequest {
  operationId: string
}

export interface SchemaAnalysisProgress {
  /** Documents read so far. */
  sampled: number
  sampleSize: number
}

export interface SchemaTypeShare {
  type: BsonTypeName
  /** Values of this type. */
  count: number
}

/** One bar: values in [from, to) (the last bar includes `to`). */
export interface HistogramBin {
  from: number
  to: number
  count: number
}

export interface Histogram {
  bins: HistogramBin[]
  /**
   * True when more values were seen than kept for the histogram: the bars come from a random
   * subset of the values, scaled to the total.
   */
  approximate: boolean
}

/** int, long, double and decimal values together. */
export interface NumberSummary {
  count: number
  /** The smallest and largest value, with their own BSON type. */
  min: EjsonPayload
  max: EjsonPayload
  histogram: Histogram
}

export interface DateSummary {
  count: number
  min: EjsonPayload
  max: EjsonPayload
  /** Bars over epoch milliseconds. */
  histogram: Histogram
}

export interface ObjectIdSummary {
  count: number
  min: EjsonPayload
  max: EjsonPayload
  /** Creation times (ISO) read from the ids' timestamps. */
  firstTime: string
  lastTime: string
  /** Bars over the creation times, in epoch milliseconds. */
  histogram: Histogram
}

export interface TopValue {
  /** The string, cut to SCHEMA_TOP_VALUE_LENGTH characters when `truncated`. */
  value: string
  count: number
  truncated?: boolean
}

export interface StringSummary {
  count: number
  /** Length in characters (UTF-16 code units). */
  minLength: number
  maxLength: number
  top: TopValue[]
  /** False when too many distinct strings were seen to count them all: counts are lower bounds. */
  exact: boolean
}

export interface BooleanSummary {
  trueCount: number
  falseCount: number
}

export interface ArraySummary {
  count: number
  minLength: number
  maxLength: number
  averageLength: number
  /** Types of the elements, most frequent first. */
  elementTypes: SchemaTypeShare[]
}

export interface AnalyzedField {
  /** Dotted path; elements of arrays are walked through (`items.sku`). */
  path: string
  /** Sampled documents that contain the path. */
  count: number
  /** Values seen (more than `count` for fields inside arrays of documents). */
  values: number
  /** Types of the values, most frequent first. */
  types: SchemaTypeShare[]
  /** Distinct scalar values in the sample. */
  distinct: number
  /** True when `distinct` is an estimate (too many values to keep them all). */
  distinctEstimated: boolean
  numbers?: NumberSummary
  dates?: DateSummary
  objectIds?: ObjectIdSummary
  strings?: StringSummary
  booleans?: BooleanSummary
  arrays?: ArraySummary
}

export interface SchemaAnalysis {
  database: string
  collection: string
  /** Requested sample size. */
  sampleSize: number
  /** Documents actually read (fewer when the collection or filter has fewer). */
  sampled: number
  /** The filter as typed ('' = none). */
  filter: string
  /** Sorted by path. */
  fields: AnalyzedField[]
  /** True when the path limit was reached and some paths were left out. */
  truncated: boolean
  durationMs: number
  /** ISO time the analysis finished. */
  analyzedAt: string
}
