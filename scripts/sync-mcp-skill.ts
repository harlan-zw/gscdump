// Copies the MCP Skill from gscdump.com into the plugin.
//
// The Skill describes the hosted MCP tools, so its one source is
// `skills/gscdump-mcp/SKILL.md` in the gscdump.com repository. The site serves
// it with a SHA-256 digest. A plugin installs from this repository, so it needs
// the file here. `check-agent-artifacts.ts` fails when the copy is not the file
// that this script wrote.
//
// Usage, from the repository root:
//   pnpm skill:sync-mcp                    # the published Skill
//   pnpm skill:sync-mcp --from <SKILL.md>  # a Skill that is not deployed yet
//   pnpm skill:sync-mcp --check            # fail when the published Skill differs, warn when the site does not answer

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SKILL_URL = 'https://gscdump.com/skills/gscdump-mcp/SKILL.md'
const INDEX_URL = 'https://gscdump.com/.well-known/agent-skills/index.json'
export const MCP_SKILL_COPY = 'plugins/gscdump/skills/gscdump-mcp/SKILL.md'
export const MCP_SKILL_RECORD = 'scripts/mcp-skill-source.json'

export function skillDigest(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function assertMcpSkill(bytes: Uint8Array): void {
  if (!/^---\r?\nname: gscdump-mcp\r?\n/.test(new TextDecoder().decode(bytes)))
    throw new Error('The file does not start with the gscdump-mcp Skill frontmatter.')
}

/** The site did not give one Skill to compare with. It says nothing about the copy. */
class SkillUnreachable extends Error {}

/** The published Skill. Its bytes must match the digest that the site lists. */
export async function publishedMcpSkill(request: typeof fetch = fetch): Promise<Uint8Array> {
  const read = async (url: string) => {
    const response = await request(url, { signal: AbortSignal.timeout(30_000) }).catch((error: unknown) => {
      throw new SkillUnreachable(`${url} did not answer.`, { cause: error })
    })
    if (!response.ok)
      throw new SkillUnreachable(`${url} answered ${response.status}.`)
    return response
  }
  const [skill, index] = await Promise.all([
    read(SKILL_URL).then(async response => new Uint8Array(await response.arrayBuffer())),
    read(INDEX_URL).then(response => response.json() as Promise<{ skills?: Array<{ name?: unknown, digest?: unknown }> }>),
  ])
  assertMcpSkill(skill)
  const listed = index.skills?.find(entry => entry.name === 'gscdump-mcp')?.digest
  if (listed !== skillDigest(skill))
    throw new SkillUnreachable(`The digest of ${SKILL_URL} is not the one that ${INDEX_URL} lists. A deploy can be running. Try again.`)
  return skill
}

export async function writeMcpSkillCopy(root: string, skill: Uint8Array): Promise<void> {
  assertMcpSkill(skill)
  await writeFile(path.join(root, MCP_SKILL_COPY), skill)
  await writeFile(path.join(root, MCP_SKILL_RECORD), `${JSON.stringify({ source: SKILL_URL, digest: skillDigest(skill) }, null, 2)}\n`)
}

/** Fails when somebody edited the copy. It needs no network. */
export async function checkMcpSkillCopy(root: string): Promise<void> {
  const record = JSON.parse(await readFile(path.join(root, MCP_SKILL_RECORD), 'utf8')) as { digest?: unknown }
  if (record.digest !== skillDigest(await readFile(path.join(root, MCP_SKILL_COPY))))
    throw new Error(`${MCP_SKILL_COPY} was edited here. Change the Skill in the gscdump.com repository, then run \`pnpm skill:sync-mcp\`.`)
}

/** Fails only when the site publishes another Skill. */
export async function comparePublishedMcpSkill(root: string, request: typeof fetch = fetch): Promise<{ _tag: 'Current' } | { _tag: 'Unreachable', reason: string }> {
  const published = await publishedMcpSkill(request).catch((error: unknown) => {
    if (error instanceof SkillUnreachable)
      return error
    throw error
  })
  if (published instanceof SkillUnreachable)
    return { _tag: 'Unreachable', reason: published.message }
  if (skillDigest(published) !== skillDigest(await readFile(path.join(root, MCP_SKILL_COPY))))
    throw new Error('gscdump.com publishes another version of the MCP Skill. Run `pnpm skill:sync-mcp`.')
  return { _tag: 'Current' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const [option, file, ...rest] = process.argv.slice(2)
  if (option === '--check' && !file) {
    const result = await comparePublishedMcpSkill(root)
    console.log(result._tag === 'Current'
      ? 'The plugin holds the published MCP Skill.'
      : `${process.env.GITHUB_ACTIONS ? '::warning::' : 'Warning: '}The MCP Skill was not compared. ${result.reason}`)
  }
  else if (!option || (option === '--from' && file && rest.length === 0)) {
    await writeMcpSkillCopy(root, file ? await readFile(file) : await publishedMcpSkill())
    console.log(`Wrote ${MCP_SKILL_COPY}`)
  }
  else {
    throw new Error('Usage: pnpm skill:sync-mcp [--check | --from <SKILL.md>]')
  }
}
