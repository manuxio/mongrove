import { fromIpc, type EjsonPayload } from '@shared/bson-serialize'

/** Decodes a canonical EJSON payload from main (BSON values); null when absent or invalid. */
export function decodePayload(payload: EjsonPayload | undefined): unknown {
  if (payload === undefined) return null
  try {
    return fromIpc(payload)
  } catch {
    return null
  }
}
