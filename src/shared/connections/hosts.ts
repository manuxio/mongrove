import type { HostPort } from '../types/connection'

/** `host:port`, with IPv6 literals in brackets (`[::1]:27017`). */
export function formatHostPort({ host, port }: HostPort): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`
}

/** A comma-separated seed list for a mongodb:// URI. */
export function formatHostList(hosts: readonly HostPort[]): string {
  return hosts.map(formatHostPort).join(',')
}
