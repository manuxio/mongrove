import type { ConnectionConfig } from '../types/connection'
import { formatHostPort } from './hosts'
import { describeUri } from './uri'

export type ConnectionTagKey = 'direct' | 'replicaSet' | 'srv'

export interface ConnectionLabelParts {
  name: string
  /** `host:port` for direct connections, the SRV host name, '' for replica sets. */
  address: string
  /** Translated by the renderer: `[direct]`, `[replica set: rs0]`, `[srv]`. */
  tag: { key: ConnectionTagKey; replicaSet?: string }
}

/**
 * The parts of the tree label (§1): `Name host:port [direct]`, `Name [replica set: rsName]`,
 * and for URI connections `Name host [srv]` (or the direct / replica set form for a mongodb://
 * URI). The tag words are user-visible, so the renderer translates `tag.key`.
 */
export function connectionLabelParts(config: ConnectionConfig): ConnectionLabelParts {
  const name = config.name
  if (config.kind === 'direct') {
    const first = config.hosts[0]
    return { name, address: first ? formatHostPort(first) : '', tag: { key: 'direct' } }
  }
  if (config.kind === 'replicaSet') {
    return {
      name,
      address: '',
      tag: { key: 'replicaSet', replicaSet: config.replicaSetName ?? '' }
    }
  }
  const info = config.uri ? describeUri(config.uri) : null
  const first = info?.hosts[0]
  if (!info || !first) return { name, address: '', tag: { key: 'direct' } }
  if (info.srv) return { name, address: first.host, tag: { key: 'srv' } }
  if (info.replicaSet) {
    return { name, address: '', tag: { key: 'replicaSet', replicaSet: info.replicaSet } }
  }
  return { name, address: formatHostPort(first), tag: { key: 'direct' } }
}

/**
 * A short, language-neutral host description: `10.0.0.11:27017` (direct), `rs0` (replica
 * set), the host name of a URI. The SSH host is never included.
 */
export function connectionHostSummary(config: ConnectionConfig): string {
  if (config.kind === 'direct') {
    const first = config.hosts[0]
    return first ? formatHostPort(first) : ''
  }
  if (config.kind === 'replicaSet') {
    if (config.replicaSetName) return config.replicaSetName
    const first = config.hosts[0]
    return first ? formatHostPort(first) : ''
  }
  const info = config.uri ? describeUri(config.uri) : null
  const first = info?.hosts[0]
  if (!info || !first) return ''
  return info.srv ? first.host : formatHostPort(first)
}
