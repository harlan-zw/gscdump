import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const execute = promisify(execFile)

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJsonRecord(file: string, label: string): Promise<JsonRecord> {
  let source: string
  try {
    source = await readFile(file, 'utf8')
  }
  catch (error) {
    throw new Error(`${label} is missing: ${file}`, { cause: error })
  }

  let value: unknown
  try {
    value = JSON.parse(source)
  }
  catch (error) {
    throw new Error(`Invalid JSON in ${label}: ${file}`, { cause: error })
  }

  if (!isRecord(value)) {
    throw new TypeError(`${label} must contain a JSON object: ${file}`)
  }
  return value
}

function requireString(record: JsonRecord, field: string, label: string): void {
  const value = record[field]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label} field "${field}" must be a non-empty string`)
  }
}

function resolvePluginReference(pluginRoot: string, reference: unknown, label: string): string {
  if (typeof reference !== 'string' || reference.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path`)
  }
  if (path.isAbsolute(reference)) {
    throw new Error(`${label} must be relative to the plugin root: ${reference}`)
  }

  const rootPath = path.resolve(pluginRoot)
  const resolved = path.resolve(rootPath, reference)
  const relative = path.relative(rootPath, resolved)
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`${label} escapes the plugin root: ${reference}`)
  }
  return resolved
}

async function requirePath(file: string, label: string, reference: string, directory: boolean): Promise<void> {
  try {
    const info = await stat(file)
    if (directory ? !info.isDirectory() : !info.isFile()) {
      throw new Error('wrong path type')
    }
  }
  catch (error) {
    throw new Error(`${label} does not exist or is not a ${directory ? 'directory' : 'file'}: ${reference}`, { cause: error })
  }
}

function validateMcpServers(servers: unknown, label: string): void {
  if (!isRecord(servers) || Object.keys(servers).length === 0) {
    throw new TypeError(`${label} must contain at least one MCP server`)
  }
  for (const [name, server] of Object.entries(servers)) {
    if (!isRecord(server)) {
      throw new TypeError(`${label} entry "${name}" must be a JSON object`)
    }
    if (server.type === 'http' || Object.hasOwn(server, 'url')) {
      requireString(server, 'url', `${label} entry "${name}"`)
    }
    else {
      requireString(server, 'command', `${label} entry "${name}"`)
    }
  }
}

export async function validateCopilotPlugin(pluginRoot: string): Promise<void> {
  const manifestPath = path.join(pluginRoot, '.github/plugin/plugin.json')
  const manifest = await readJsonRecord(manifestPath, 'Copilot plugin manifest')
  for (const field of ['name', 'displayName', 'description', 'version']) {
    requireString(manifest, field, 'Copilot plugin manifest')
  }

  if (!Array.isArray(manifest.skills) || manifest.skills.length === 0) {
    throw new TypeError('Copilot plugin manifest field "skills" must contain at least one path')
  }
  for (const reference of manifest.skills) {
    const skillPath = resolvePluginReference(pluginRoot, reference, 'Copilot plugin skill path')
    await requirePath(skillPath, 'Copilot plugin skill path', String(reference), true)
    await requirePath(path.join(skillPath, 'SKILL.md'), 'Copilot plugin skill file', `${String(reference)}/SKILL.md`, false)
  }

  if (typeof manifest.mcpServers === 'string') {
    const reference = manifest.mcpServers
    const configPath = resolvePluginReference(pluginRoot, reference, 'Copilot plugin MCP server path')
    await requirePath(configPath, 'Copilot plugin MCP server path', reference, false)
    const config = await readJsonRecord(configPath, 'Copilot plugin MCP server config')
    validateMcpServers(config.mcpServers, 'Copilot plugin MCP server config')
  }
  else {
    validateMcpServers(manifest.mcpServers, 'Copilot plugin manifest MCP servers')
  }
}

export async function checkAgentArtifacts(): Promise<void> {
  await validateCopilotPlugin(path.join(root, 'plugins/gscdump'))

  const scratchRoot = path.join(os.homedir(), 'scratch')
  await mkdir(scratchRoot, { recursive: true })
  const target = await mkdtemp(path.join(scratchRoot, 'gscdump-agent-artifacts-'))
  const cli = path.join(root, 'packages/cli/bin/gscdump.mjs')

  async function run(...args: string[]): Promise<Record<string, unknown>> {
    const { stdout } = await execute(process.execPath, [cli, ...args], { cwd: root, timeout: 30_000 })
    return JSON.parse(stdout)
  }

  try {
    const installed = await run('skill', 'install', '--agent', 'codex', '--target', target, '--json')
    assert.equal(typeof installed.digest, 'string')
    const status = await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')
    assert.equal(status.state, 'current')
    assert.equal(status.installedDigest, installed.digest)
    await appendFile(path.join(target, 'gscdump/references/hosted-inspection.md'), '\nArtifact regression probe.\n')
    assert.equal((await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')).state, 'stale')
    await run('skill', 'install', '--agent', 'codex', '--target', target, '--json')
    assert.equal((await run('skill', 'status', '--agent', 'codex', '--target', target, '--json')).state, 'current')
    console.log('Agent artifact gate passed: Copilot plugin, install, complete digest, reference drift, and refresh.')
  }
  finally {
    await rm(target, { recursive: true, force: true })
  }
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await checkAgentArtifacts()
}
