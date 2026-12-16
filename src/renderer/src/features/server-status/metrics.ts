/**
 * Rates computed from consecutive server status samples (features/server-status.md):
 * operations per second by type and network traffic. Pure functions, unit-tested.
 */
import {
  OP_TYPES,
  type OpCounters,
  type OpType,
  type ServerStatusSnapshot
} from '@shared/types/server-status'

/** How far back the chart goes. */
export const CHART_WINDOW_MS = 15 * 60 * 1000

/** The counters of one sample, with the time it was taken (ms since epoch). */
export interface Sample {
  at: number
  /** Server uptime: a smaller value than the previous sample means a restart. */
  uptimeSeconds: number
  opcounters: OpCounters
  bytesIn: number
  bytesOut: number
}

/** Rates between two samples, stamped at the later one. */
export interface RatePoint {
  at: number
  ops: Record<OpType, number>
  /** Sum of every type. */
  total: number
  bytesInPerSec: number
  bytesOutPerSec: number
}

export function toSample(snapshot: ServerStatusSnapshot, receivedAt: number): Sample {
  const at = Date.parse(snapshot.sampledAt)
  return {
    at: Number.isNaN(at) ? receivedAt : at,
    uptimeSeconds: snapshot.uptimeSeconds,
    opcounters: snapshot.opcounters,
    bytesIn: snapshot.network.bytesIn,
    bytesOut: snapshot.network.bytesOut
  }
}

/**
 * Adds a sample and drops those older than the window (one extra is kept so the first
 * rate of the window can be computed). A sample not newer than the last is ignored.
 */
export function appendSample(
  samples: readonly Sample[],
  sample: Sample,
  windowMs = CHART_WINDOW_MS
): Sample[] {
  const last = samples[samples.length - 1]
  if (last && sample.at <= last.at) return [...samples]
  const next = [...samples, sample]
  const from = sample.at - windowMs
  const firstInside = next.findIndex((s) => s.at >= from)
  return next.slice(Math.max(0, firstInside - 1))
}

/** Per-second rates between each pair of consecutive samples; restarts are skipped. */
export function computeRates(samples: readonly Sample[]): RatePoint[] {
  const points: RatePoint[] = []
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1]
    const current = samples[i]
    if (!previous || !current) continue
    const seconds = (current.at - previous.at) / 1000
    if (seconds <= 0 || current.uptimeSeconds < previous.uptimeSeconds) continue
    const rate = (a: number, b: number): number => Math.max(0, (b - a) / seconds)
    const ops = {} as Record<OpType, number>
    let total = 0
    for (const type of OP_TYPES) {
      ops[type] = rate(previous.opcounters[type], current.opcounters[type])
      total += ops[type]
    }
    points.push({
      at: current.at,
      ops,
      total,
      bytesInPerSec: rate(previous.bytesIn, current.bytesIn),
      bytesOutPerSec: rate(previous.bytesOut, current.bytesOut)
    })
  }
  return points
}

/** Highest total of the points (0 when there are none). */
export function peakTotal(points: readonly RatePoint[]): number {
  return points.reduce((max, p) => Math.max(max, p.total), 0)
}

/** A "nice" upper bound for the chart's y axis (1, 2 or 5 × a power of ten). */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 5, 10]) if (value <= step * power) return step * power
  return 10 * power
}

/** Replication lag of a secondary worth a warning (seconds). */
export const LAG_WARNING_SECONDS = 10

export type Health = 'healthy' | 'warning' | 'critical'

/**
 * Overall health shown next to the server name: critical when a replica set member is
 * down; warning when a secondary lags, connections are nearly exhausted or the cache is
 * almost full of dirty data; healthy otherwise.
 */
export function overallHealth(snapshot: ServerStatusSnapshot): Health {
  const replication = snapshot.replication
  if (replication?.available) {
    if (replication.members.some((m) => m.health !== 1 && m.state !== 'ARBITER')) {
      return 'critical'
    }
    if (replication.members.some((m) => (m.lagSeconds ?? 0) >= LAG_WARNING_SECONDS)) {
      return 'warning'
    }
  }
  const { current, available } = snapshot.connections
  if (available >= 0 && current + available > 0 && available / (current + available) < 0.05) {
    return 'warning'
  }
  const cache = snapshot.cache
  if (cache?.dirtyBytes !== undefined && cache.maxBytes > 0) {
    if (cache.dirtyBytes / cache.maxBytes > 0.2) return 'warning'
  }
  return 'healthy'
}

/** Uptime split into days, hours and minutes (for an ICU message). */
export function uptimeParts(seconds: number): { days: number; hours: number; minutes: number } {
  const total = Math.max(0, Math.floor(seconds))
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60)
  }
}
