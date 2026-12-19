import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pluginRoot = path.resolve('plugins/gscdump')

describe('github copilot plugin', () => {
  it('declares discoverable skills and the hosted MCP server', async () => {
    const manifestPath = path.join(pluginRoot, '.github/plugin/plugin.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))

    expect(manifest).toMatchObject({
      name: 'gscdump',
      version: '0.2.1',
      repository: 'https://github.com/harlan-zw/gscdump',
      mcpServers: '.mcp.json',
    })
    expect(manifest.skills).toEqual(['skills/gscdump-mcp', 'skills/weekly-site-check'])

    const mcpPath = path.resolve(pluginRoot, manifest.mcpServers)
    const mcpConfig = JSON.parse(await readFile(mcpPath, 'utf8'))
    expect(mcpConfig.mcpServers.gscdump).toEqual({
      type: 'http',
      url: 'https://gscdump.com/mcp',
    })

    await Promise.all(manifest.skills.map((skill: string) =>
      access(path.resolve(pluginRoot, skill, 'SKILL.md')),
    ))
  })
})
