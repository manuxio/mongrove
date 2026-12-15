import { describe, expect, it } from 'vitest'
import {
  claudeCodeCommand,
  claudeCodeOAuthCommand,
  claudeDesktopConfig,
  clientSnippet,
  genericJsonConfig,
  TOKEN_PLACEHOLDER
} from './client-config'

const URL = 'https://mongrove.example.com/mcp'
const TOKEN = 'mgv_pat_abc123'

describe('MCP client configurations', () => {
  it('builds the Claude Code commands', () => {
    expect(claudeCodeCommand(URL, TOKEN)).toBe(
      `claude mcp add --transport http mongrove ${URL} --header "Authorization: Bearer ${TOKEN}"`
    )
    expect(claudeCodeOAuthCommand(URL)).toBe(`claude mcp add --transport http mongrove ${URL}`)
  })

  it('uses the placeholder without a token', () => {
    expect(claudeCodeCommand(URL)).toContain(`Bearer ${TOKEN_PLACEHOLDER}`)
    expect(claudeCodeCommand(URL, '  ')).toContain(`Bearer ${TOKEN_PLACEHOLDER}`)
    expect(genericJsonConfig(URL, null)).toContain(TOKEN_PLACEHOLDER)
  })

  it('builds the Claude Desktop bridge configuration', () => {
    const parsed = JSON.parse(claudeDesktopConfig(URL, TOKEN)) as {
      mcpServers: { mongrove: { command: string; args: string[]; env: Record<string, string> } }
    }
    expect(parsed.mcpServers.mongrove).toEqual({
      command: 'npx',
      args: ['-y', 'mcp-remote', URL, '--header', 'Authorization:${MONGROVE_TOKEN}'],
      env: { MONGROVE_TOKEN: `Bearer ${TOKEN}` }
    })
  })

  it('builds the generic JSON configuration', () => {
    expect(JSON.parse(genericJsonConfig(URL, TOKEN))).toEqual({
      mcpServers: {
        mongrove: { type: 'http', url: URL, headers: { Authorization: `Bearer ${TOKEN}` } }
      }
    })
  })

  it('dispatches by client kind', () => {
    expect(clientSnippet('claudeCode', URL, TOKEN)).toBe(claudeCodeCommand(URL, TOKEN))
    expect(clientSnippet('claudeDesktop', URL, TOKEN)).toBe(claudeDesktopConfig(URL, TOKEN))
    expect(clientSnippet('json', URL, TOKEN)).toBe(genericJsonConfig(URL, TOKEN))
  })
})
