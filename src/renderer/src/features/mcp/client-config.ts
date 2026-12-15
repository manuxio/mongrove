/**
 * Ready-to-copy client configurations for the MCP endpoint (features/mcp-server.md, user
 * menu › MCP). Pure functions: the dialog shows them, tests check them.
 */

export const MCP_CLIENT_KINDS = ['claudeCode', 'claudeDesktop', 'json'] as const
export type McpClientKind = (typeof MCP_CLIENT_KINDS)[number]

/** Shown in place of a personal token until the user creates one. */
export const TOKEN_PLACEHOLDER = '<token>'

/** Name of the server entry in every configuration. */
export const MCP_SERVER_NAME = 'mongrove'

function tokenOf(token: string | null | undefined): string {
  return token && token.trim() !== '' ? token : TOKEN_PLACEHOLDER
}

/** Claude Code with a personal token (HTTP transport and a bearer header). */
export function claudeCodeCommand(url: string, token?: string | null): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${url} --header "Authorization: Bearer ${tokenOf(token)}"`
}

/** Claude Code with OAuth: no header; `/mcp` in Claude Code signs in through the browser. */
export function claudeCodeOAuthCommand(url: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${url}`
}

/**
 * Claude Desktop through the `mcp-remote` bridge. The header goes through an environment
 * variable, so the argument has no space (some platforms split arguments on spaces).
 */
export function claudeDesktopConfig(url: string, token?: string | null): string {
  const config = {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        command: 'npx',
        args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${MONGROVE_TOKEN}'],
        env: { MONGROVE_TOKEN: `Bearer ${tokenOf(token)}` }
      }
    }
  }
  return JSON.stringify(config, null, 2)
}

/** Generic `mcpServers` JSON for clients that speak Streamable HTTP. */
export function genericJsonConfig(url: string, token?: string | null): string {
  const config = {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: 'http',
        url,
        headers: { Authorization: `Bearer ${tokenOf(token)}` }
      }
    }
  }
  return JSON.stringify(config, null, 2)
}

export function clientSnippet(kind: McpClientKind, url: string, token?: string | null): string {
  switch (kind) {
    case 'claudeCode':
      return claudeCodeCommand(url, token)
    case 'claudeDesktop':
      return claudeDesktopConfig(url, token)
    case 'json':
      return genericJsonConfig(url, token)
  }
}
