import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { checkMcpSkillCopy } from './sync-mcp-skill.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const execute = promisify(execFile)
const scratchRoot = path.join(os.homedir(), 'scratch')
await mkdir(scratchRoot, { recursive: true })
const target = await mkdtemp(path.join(scratchRoot, 'gscdump-agent-artifacts-'))
const cli = path.join(root, 'packages/cli/bin/gscdump.mjs')
const pluginRoot = path.join(root, 'plugins/gscdump')

async function readJson(file: string): Promise<Record<string, unknown>> {
  const value: unknown = JSON.parse(await readFile(file, 'utf8'))
  assert(value && typeof value === 'object' && !Array.isArray(value), `${file} must contain a JSON object.`)
  return value as Record<string, unknown>
}

async function checkRelativePath(reference: unknown, label: string): Promise<string> {
  assert.equal(typeof reference, 'string', `${label} must be a relative path.`)
  assert(reference.startsWith('./'), `${label} must start with "./": ${reference}`)
  const resolved = path.resolve(pluginRoot, reference)
  assert(resolved.startsWith(`${pluginRoot}${path.sep}`), `${label} must stay inside the plugin directory.`)
  await stat(resolved)
  return resolved
}

async function checkCopilotPlugin(): Promise<void> {
  const claudeManifest = await readJson(path.join(pluginRoot, '.claude-plugin/plugin.json'))
  const copilotManifest = await readJson(path.join(pluginRoot, '.github/plugin/plugin.json'))
  const agentPluginManifest = await readJson(path.join(pluginRoot, 'plugin.json'))
  const legacyMetadata = ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords'] as const
  const sharedMetadata = ['name', 'version', 'author', 'repository', 'license', 'keywords'] as const

  for (const field of legacyMetadata)
    assert.deepEqual(copilotManifest[field], claudeManifest[field], `Copilot ${field} metadata must match Claude metadata.`)
  for (const field of sharedMetadata)
    assert.deepEqual(agentPluginManifest[field], claudeManifest[field], `Agent Plugins ${field} metadata must match Claude metadata.`)

  assert.equal(agentPluginManifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json')
  assert.equal(typeof agentPluginManifest.description, 'string')
  assert.equal(agentPluginManifest.homepage, 'https://gscdump.com/mcp')

  const skills = copilotManifest.skills
  assert(Array.isArray(skills), 'Copilot skills must be an array of relative paths.')
  assert(skills.length > 0, 'Copilot plugin must expose at least one skill.')
  const skillPaths = await Promise.all(skills.map(skill => checkRelativePath(skill, 'Copilot skill path')))
  await Promise.all(skillPaths.map(skillPath => stat(path.join(skillPath, 'SKILL.md'))))

  const skillDirectories = (await readdir(path.join(pluginRoot, 'skills'), { withFileTypes: true }))
    .filter(entry => entry.isDirectory())
    .map(entry => `./skills/${entry.name}`)
    .sort()
  assert.deepEqual([...skills].sort(), skillDirectories, 'Copilot skill paths must match the plugin layout.')

  const mcpFile = await checkRelativePath(copilotManifest.mcpServers, 'Copilot MCP config path')
  const mcpConfig = await readJson(mcpFile)
  assert.equal(mcpFile, path.join(pluginRoot, '.mcp.json'), 'Copilot plugin must use the existing .mcp.json.')
  const servers = mcpConfig.mcpServers
  assert(servers && typeof servers === 'object' && !Array.isArray(servers), 'MCP config must define mcpServers.')
  const gscdumpServer = (servers as Record<string, unknown>).gscdump
  assert(gscdumpServer && typeof gscdumpServer === 'object' && !Array.isArray(gscdumpServer), 'MCP config must define gscdump.')
  assert.equal((gscdumpServer as Record<string, unknown>).type, 'http')
  assert.equal((gscdumpServer as Record<string, unknown>).url, 'https://gscdump.com/mcp')

  const agentMcpConfig = await readJson(path.join(pluginRoot, 'mcp.json'))
  assert.equal(agentMcpConfig.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json')
  const agentServers = agentMcpConfig.mcpServers
  assert(agentServers && typeof agentServers === 'object' && !Array.isArray(agentServers), 'Agent Plugins MCP config must define mcpServers.')
  assert.deepEqual((agentServers as Record<string, unknown>).gscdump, {
    type: 'streamable-http',
    url: 'https://gscdump.com/mcp',
  })

  const readme = await readFile(path.join(pluginRoot, 'README.md'), 'utf8')
  assert.match(readme, /GitHub Copilot/, 'Plugin README must document GitHub Copilot installation.')
  assert.match(readme, /gscdump-mcp/, 'Plugin README must name the gscdump-mcp skill.')
  assert.match(readme, /weekly-site-check/, 'Plugin README must name the weekly-site-check skill.')
}

async function run(...args: string[]): Promise<Record<string, unknown>> {
  const { stdout } = await execute(process.execPath, [cli, ...args], { cwd: root, timeout: 30_000 })
  return JSON.parse(stdout)
}

try {
  await checkCopilotPlugin()
  await checkMcpSkillCopy(root)
  const installed = await run('skill', 'install', '--agent', 'codex', '--target', target, '--json')
  assert.equal(typeof installed.digest, 'string')
  const status = await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')
  assert.equal(status.state, 'current')
  assert.equal(status.installedDigest, installed.digest)
  await appendFile(path.join(target, 'gscdump/references/hosted-inspection.md'), '\nArtifact regression probe.\n')
  assert.equal((await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')).state, 'stale')
  await run('skill', 'install', '--agent', 'codex', '--target', target, '--json')
  assert.equal((await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')).state, 'current')
  console.log('Agent artifact gate passed: Copilot package, MCP Skill copy, install, complete digest, reference drift, and refresh.')
}
finally {
  await rm(target, { recursive: true, force: true })
}
