import { describe, expect, it } from 'vitest'
import {
  claudeCodeStdioCommand,
  claudeDesktopStdioConfig,
  desktopSnippet,
  maskedToken,
  shellWord,
  sizeParts
} from './desktop-config'

const stdio = {
  command: 'C:\\Program Files\\Mongrove\\Mongrove.exe',
  args: [
    'C:\\Program Files\\Mongrove\\resources\\app.asar\\out\\main\\mcp-bridge.js',
    '\\\\.\\pipe\\mongrove-mcp-0123456789abcdef'
  ],
  env: { ELECTRON_RUN_AS_NODE: '1' }
}
const url = 'http://127.0.0.1:27097/mcp'

describe('desktop client configurations', () => {
  it('runs the stdio launcher in Node mode for Claude Desktop', () => {
    expect(JSON.parse(claudeDesktopStdioConfig(stdio))).toEqual({
      mcpServers: { mongrove: { command: stdio.command, args: stdio.args, env: stdio.env } }
    })
    expect(desktopSnippet('claudeDesktop', url, 'mgv_x', stdio)).not.toContain('mgv_x')
  })

  it('uses HTTP with the token for Claude Code and generic JSON', () => {
    expect(desktopSnippet('claudeCode', url, 'mgv_abc', stdio)).toBe(
      `claude mcp add --transport http mongrove ${url} --header "Authorization: Bearer mgv_abc"`
    )
    expect(JSON.parse(desktopSnippet('json', url, 'mgv_abc', stdio))).toEqual({
      mcpServers: {
        mongrove: { type: 'http', url, headers: { Authorization: 'Bearer mgv_abc' } }
      }
    })
  })

  it('quotes paths with spaces in the stdio command', () => {
    expect(shellWord('--mcp-stdio')).toBe('--mcp-stdio')
    expect(shellWord('C:\\My Dir\\')).toBe('"C:\\My Dir\\\\"')
    expect(shellWord('say "hi"\\')).toBe('"say \\"hi\\"\\\\"')
    expect(shellWord('a\\"b')).toBe('"a\\\\\\"b"')
    expect(claudeCodeStdioCommand(stdio)).toBe(
      'claude mcp add mongrove -e ELECTRON_RUN_AS_NODE=1 -- ' +
        '"C:\\Program Files\\Mongrove\\Mongrove.exe" ' +
        '"C:\\Program Files\\Mongrove\\resources\\app.asar\\out\\main\\mcp-bridge.js" ' +
        '\\\\.\\pipe\\mongrove-mcp-0123456789abcdef'
    )
  })

  it('masks the token and formats sizes', () => {
    expect(maskedToken('3f9a')).toBe('mgv_••••••••3f9a')
    expect(sizeParts(256 * 1024)).toEqual({ value: 256, unit: 'KB' })
    expect(sizeParts(4 * 1024 * 1024)).toEqual({ value: 4, unit: 'MB' })
  })
})
