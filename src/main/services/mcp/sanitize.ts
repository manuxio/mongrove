/**
 * Keeps credentials and addresses out of what MCP clients see (features/mcp-server.md,
 * "Safety"): MongoDB and driver messages may name hosts, user names or connection strings.
 */
import type { ConnectionConfig } from '@shared/types/connection'

const URI_PATTERN = /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** URI options whose values name hosts, users or local files. */
const SENSITIVE_URI_OPTIONS = new Set([
  'proxyhost',
  'proxyusername',
  'tlscafile',
  'tlscertificatefile',
  'tlscertificatekeyfile',
  'tlscrlfile',
  'sslca',
  'sslcert',
  'sslkey'
])

/** A file path as written, and with the other kind of slash (messages may use either). */
function pathForms(path: string): string[] {
  return [path, path.replace(/\\/g, '/'), path.replace(/\//g, '\\')]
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
  // Local file paths reveal user names and folder layouts.
  for (const path of [
    config.tls.caFile,
    config.tls.certificateFile,
    config.tls.keyFile,
    config.ssh.privateKeyFile
  ]) {
    if (path) for (const form of pathForms(path)) values.add(form)
  }
  if (config.uri) {
    values.add(config.uri)
    const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(config.uri)
    for (const hostPort of match?.[1]?.split(',') ?? []) {
      const host = hostPort.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
      if (host) values.add(host)
    }
    const query = config.uri.split('?')[1]
    if (query) {
      for (const [key, value] of new URLSearchParams(query)) {
        const name = key.toLowerCase()
        if (!SENSITIVE_URI_OPTIONS.has(name) || value === '') continue
        const isPath = name.startsWith('tls') || name.startsWith('ssl')
        for (const form of isPath ? pathForms(value) : [value]) values.add(form)
      }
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
