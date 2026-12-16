import { ConfigError } from '../config'

/** Default largest GridFS upload in server mode (features/gridfs.md). */
export const DEFAULT_GRIDFS_MAX_UPLOAD_MB = 1024

const MAX_ALLOWED_MB = 1024 * 1024

/**
 * `MONGROVE_GRIDFS_MAX_UPLOAD_MB`: the largest file a browser may upload into a GridFS
 * bucket, in MiB (default 1024). Throws a `ConfigError` when it is not a positive integer.
 */
export function gridFsMaxUploadBytes(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env['MONGROVE_GRIDFS_MAX_UPLOAD_MB']?.trim()
  if (!raw) return DEFAULT_GRIDFS_MAX_UPLOAD_MB * 1024 * 1024
  const mb = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(mb) || mb < 1 || mb > MAX_ALLOWED_MB) {
    throw new ConfigError([
      `MONGROVE_GRIDFS_MAX_UPLOAD_MB must be an integer from 1 to ${MAX_ALLOWED_MB}`
    ])
  }
  return mb * 1024 * 1024
}
