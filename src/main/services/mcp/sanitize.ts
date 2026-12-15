/**
 * Keeps credentials and addresses out of what MCP clients see (features/mcp-server.md,
 * "Safety"): MongoDB and driver messages may name hosts, user names or connection strings.
 */
import type { ConnectionConfig } from '@shared/types/connection'

const URI_PATTERN = /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Values of a configuration that must never appear in a tool result or error. */
export function sensitiveValues(config: ConnectionConfig): string[] {
  const values = new Set<string>()
  for (const { host } of config.hosts) values.add(host)
  if (config.auth.username) values.add(config.auth.username)
  if (config.ssh.enabled || config.ssh.host) {
    if (config.ssh.host) values.add(config.ssh.host)
    if (config.ssh.username) values.add(config.ssh.username)
  }
  if (config.uri) {
    values.add(config.uri)
    const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(config.uri)
    for (const hostPort of match?.[1]?.split(',') ?? []) {
      const host = hostPort.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
      if (host) values.add(host)
    }
  }
  // Very short values (e.g. a one-letter user) would mangle every message: hosts and user
  // names that short are not worth hiding.
  return [...values].filter((value) => value.length >= 3).sort((a, b) => b.length - a.length)
}

/** Replaces connection strings and the configuration's hosts and user names. */
export function sanitizeMessage(message: string, config?: ConnectionConfig): string {
  let result = message.replace(URI_PATTERN, '<connection string>')
  if (config) {
    for (const value of sensitiveValues(config)) {
      result = result.replace(new RegExp(`${escapeRegExp(value)}(?::\\d+)?`, 'gi'), '<hidden>')
    }
  }
  return result
}
