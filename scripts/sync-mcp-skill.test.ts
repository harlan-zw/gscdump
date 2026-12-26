import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkMcpSkillCopy, comparePublishedMcpSkill, MCP_SKILL_COPY, MCP_SKILL_RECORD, publishedMcpSkill, skillDigest, writeMcpSkillCopy } from './sync-mcp-skill.ts'

const SKILL = '---\nname: gscdump-mcp\ndescription: Workflows.\n---\n\n# Workflows\n'
let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'mcp-skill-'))
  await mkdir(path.dirname(path.join(root, MCP_SKILL_COPY)), { recursive: true })
  await mkdir(path.dirname(path.join(root, MCP_SKILL_RECORD)), { recursive: true })
})

afterEach(() => rm(root, { recursive: true, force: true }))

/** gscdump.com, which serves the Skill and lists its digest. */
function site(input: { skill?: string, digest?: string, status?: number }): typeof fetch {
  const skill = input.skill ?? SKILL
  return (async (url) => {
    if (input.status)
      return new Response('', { status: input.status })
    return String(url).endsWith('index.json')
      ? Response.json({ skills: [{ name: 'gscdump-mcp', digest: input.digest ?? skillDigest(new TextEncoder().encode(skill)) }] })
      : new Response(skill)
  }) as typeof fetch
}

describe('the plugin copy of the MCP Skill', () => {
  it('holds the exact bytes that gscdump.com publishes', async () => {
    await writeMcpSkillCopy(root, await publishedMcpSkill(site({})))

    expect(await readFile(path.join(root, MCP_SKILL_COPY), 'utf8')).toBe(SKILL)
    await expect(checkMcpSkillCopy(root)).resolves.toBeUndefined()
  })

  it('fails the check after an edit by hand', async () => {
    await writeMcpSkillCopy(root, await publishedMcpSkill(site({})))
    await writeFile(path.join(root, MCP_SKILL_COPY), `${SKILL}\nA new rule.\n`)

    await expect(checkMcpSkillCopy(root)).rejects.toThrow('gscdump.com')
  })

  it('fails the comparison only for a real difference', async () => {
    await writeMcpSkillCopy(root, await publishedMcpSkill(site({})))

    await expect(comparePublishedMcpSkill(root, site({}))).resolves.toEqual({ _tag: 'Current' })
    await expect(comparePublishedMcpSkill(root, site({ skill: `${SKILL}\nA new rule.\n` }))).rejects.toThrow('pnpm skill:sync-mcp')
  })

  it.each([
    ['the site answers with an error', site({ status: 503 })],
    ['no connection opens', (async () => { throw new TypeError('fetch failed') }) as typeof fetch],
    ['a deploy is running, so the index names another file', site({ digest: 'sha256:0' })],
  ])('says that it could not compare when %s', async (_case, request) => {
    await writeMcpSkillCopy(root, await publishedMcpSkill(site({})))

    await expect(comparePublishedMcpSkill(root, request)).resolves.toMatchObject({ _tag: 'Unreachable' })
  })

  it.each([
    ['its digest differs from the index', { digest: 'sha256:0' }, 'digest'],
    ['the site answers with an error', { status: 503 }, '503'],
    ['the file is another Skill', { skill: '---\nname: gscdump\n---\n' }, 'gscdump-mcp'],
  ])('writes nothing when %s', async (_case, input, message) => {
    await expect(publishedMcpSkill(site(input)).then(bytes => writeMcpSkillCopy(root, bytes))).rejects.toThrow(message)
    await expect(readFile(path.join(root, MCP_SKILL_COPY))).rejects.toThrow('ENOENT')
  })
})
