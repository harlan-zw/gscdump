import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { validateCopilotPlugin } from './check-agent-artifacts'

let fixtureRoot: string

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`)
}

async function createPlugin(): Promise<string> {
  const pluginRoot = await mkdtemp(path.join(os.tmpdir(), 'gscdump-copilot-plugin-'))
  await writeJson(path.join(pluginRoot, '.github/plugin/plugin.json'), {
    name: 'gscdump',
    displayName: 'gscdump',
    description: 'Google Search Console data for agents.',
    version: '0.2.2',
    skills: ['./skills/gscdump-mcp'],
    mcpServers: './.mcp.json',
  })
  await mkdir(path.join(pluginRoot, 'skills/gscdump-mcp'), { recursive: true })
  await writeFile(path.join(pluginRoot, 'skills/gscdump-mcp/SKILL.md'), '# gscdump\n')
  await writeJson(path.join(pluginRoot, '.mcp.json'), {
    mcpServers: {
      gscdump: {
        type: 'http',
        url: 'https://gscdump.com/mcp',
      },
    },
  })
  return pluginRoot
}

beforeEach(async () => {
  fixtureRoot = await createPlugin()
})

afterEach(async () => {
  await rm(fixtureRoot, { recursive: true, force: true })
})

it('accepts a complete Copilot plugin manifest', async () => {
  await expect(validateCopilotPlugin(fixtureRoot)).resolves.toBeUndefined()
})

it('rejects invalid Copilot plugin JSON', async () => {
  await writeFile(path.join(fixtureRoot, '.github/plugin/plugin.json'), '{ invalid\n')

  await expect(validateCopilotPlugin(fixtureRoot)).rejects.toThrow(/invalid JSON.*plugin\.json/i)
})

it('rejects a manifest with a missing skill path', async () => {
  await writeJson(path.join(fixtureRoot, '.github/plugin/plugin.json'), {
    name: 'gscdump',
    displayName: 'gscdump',
    description: 'Google Search Console data for agents.',
    version: '0.2.2',
    skills: ['./skills/missing'],
    mcpServers: './.mcp.json',
  })

  await expect(validateCopilotPlugin(fixtureRoot)).rejects.toThrow(/skill path.*skills\/missing/i)
})

it('rejects a manifest with a missing MCP server path', async () => {
  await writeJson(path.join(fixtureRoot, '.github/plugin/plugin.json'), {
    name: 'gscdump',
    displayName: 'gscdump',
    description: 'Google Search Console data for agents.',
    version: '0.2.2',
    skills: ['./skills/gscdump-mcp'],
    mcpServers: './missing-mcp.json',
  })

  await expect(validateCopilotPlugin(fixtureRoot)).rejects.toThrow(/MCP server path.*missing-mcp\.json/i)
})
