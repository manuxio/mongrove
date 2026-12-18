/**
 * Ready-to-copy client configurations of the desktop MCP server (Settings › MCP server).
 * Pure functions: the page shows them, tests check them.
 */
import { MCP_SERVER_NAME, claudeCodeCommand, genericJsonConfig } from '../client-config'

export const DESKTOP_CLIENT_KINDS = ['claudeDesktop', 'claudeCode', 'json'] as const
export type DesktopClientKind = (typeof DESKTOP_CLIENT_KINDS)[number]

export interface StdioCommand {
  command: string
  args: string[]
  /** Environment of the launcher (Mongrove's executable runs it in Node mode). */
  env: Record<string, string>
}

/** Claude Desktop starts Mongrove's stdio launcher (no token: new clients are approved in the app). */
export function claudeDesktopStdioConfig(stdio: StdioCommand): string {
  const { command, args, env } = stdio
  const config = { mcpServers: { [MCP_SERVER_NAME]: { command, args, env } } }
  return JSON.stringify(config, null, 2)
}

/** Quotes a command-line word when it has spaces or quotes (POSIX and Windows shells). */
export function shellWord(word: string): string {
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(word)) return word
  // Backslashes are literal except right before a quote or the closing quote: those are
  // doubled, and quotes escaped (the Windows argv rule, also read right by POSIX shells).
  return `"${word.replace(/(\\*)("|$)/g, (_, slashes: string, quote: string) => slashes + slashes + (quote ? '\\"' : ''))}"`
}

/** Claude Code with stdio (`-e` sets the launcher's environment). */
export function claudeCodeStdioCommand(stdio: StdioCommand): string {
  const env = Object.entries(stdio.env).flatMap(([key, value]) => ['-e', `${key}=${value}`])
  return ['claude mcp add', MCP_SERVER_NAME, ...env, '--', stdio.command, ...stdio.args]
    .map((part, index) => (index < 2 ? part : shellWord(part)))
    .join(' ')
}

/**
 * The snippet of a client. Claude Desktop uses stdio; Claude Code and the generic JSON use
 * Streamable HTTP with the bearer token.
 */
export function desktopSnippet(
  kind: DesktopClientKind,
  endpointUrl: string,
  token: string,
  stdio: StdioCommand
): string {
  switch (kind) {
    case 'claudeDesktop':
      return claudeDesktopStdioConfig(stdio)
    case 'claudeCode':
      return claudeCodeCommand(endpointUrl, token)
    case 'json':
      return genericJsonConfig(endpointUrl, token)
  }
}

/** The token as shown when hidden: prefix, dots and its last 4 characters. */
export function maskedToken(hint: string): string {
  return `mgv_••••••••${hint}`
}

/** Byte sizes of the limits, as "256 KB" / "1 MB" (numbers formatted by the caller). */
export function sizeParts(bytes: number): { value: number; unit: 'KB' | 'MB' } {
  return bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0
    ? { value: bytes / (1024 * 1024), unit: 'MB' }
    : { value: Math.round(bytes / 1024), unit: 'KB' }
}
