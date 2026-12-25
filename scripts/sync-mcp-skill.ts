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
//   pnpm skill:sync-mcp --check            # compare the copy with the published Skill

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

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

/** The published Skill. Its bytes must match the digest that the site lists. */
export async function publishedMcpSkill(request: typeof fetch = fetch): Promise<Uint8Array> {
  const read = async (url: string) => {
    const response = await request(url)
    if (!response.ok)
      throw new Error(`${url} answered ${response.status}.`)
    return response
  }
  const [skill, index] = await Promise.all([
    read(SKILL_URL).then(async response => new Uint8Array(await response.arrayBuffer())),
    read(INDEX_URL).then(response => response.json() as Promise<{ skills?: Array<{ name?: unknown, digest?: unknown }> }>),
  ])
  assertMcpSkill(skill)
  const listed = index.skills?.find(entry => entry.name === 'gscdump-mcp')?.digest
  if (listed !== skillDigest(skill))
    throw new Error(`The digest of ${SKILL_URL} is not the one that ${INDEX_URL} lists. A deploy can be running. Try again.`)
  return skill
}

export async function writeMcpSkillCopy(root: string, skill: Uint8Array): Promise<void> {
  assertMcpSkill(skill)
  await writeFile(path.join(root, MCP_SKILL_COPY), skill)
  await writeFile(path.join(root, MCP_SKILL_RECORD), `${JSON.stringify({ source: SKILL_URL, digest: skillDigest(skill) }, null, 2)}\n`)
}

/** Fails when somebody edited the copy, or when `published` is newer than it. */
export async function checkMcpSkillCopy(root: string, published?: Uint8Array): Promise<void> {
  const copy = skillDigest(await readFile(path.join(root, MCP_SKILL_COPY)))
  const record = JSON.parse(await readFile(path.join(root, MCP_SKILL_RECORD), 'utf8')) as { digest?: unknown }
  if (record.digest !== copy)
    throw new Error(`${MCP_SKILL_COPY} was edited here. Change the Skill in the gscdump.com repository, then run \`pnpm skill:sync-mcp\`.`)
  if (published && skillDigest(published) !== copy)
    throw new Error(`gscdump.com publishes another version of the MCP Skill. Run \`pnpm skill:sync-mcp\`.`)
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const [option, file, ...rest] = process.argv.slice(2)
  if (option === '--check' && !file) {
    await checkMcpSkillCopy(root, await publishedMcpSkill())
    console.log('The plugin holds the published MCP Skill.')
  }
  else if (!option || (option === '--from' && file && rest.length === 0)) {
    await writeMcpSkillCopy(root, file ? await readFile(file) : await publishedMcpSkill())
    console.log(`Wrote ${MCP_SKILL_COPY}`)
  }
  else {
    throw new Error('Usage: pnpm skill:sync-mcp [--check | --from <SKILL.md>]')
  }
}
