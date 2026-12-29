import type { ArgsDef, CommandDef } from 'citty'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectOf, isCallable, needsYes, OPERATIONS } from '../src/api-operations'
import { runCli } from '../src/cli'
import { CLI_SUBCOMMANDS } from '../src/command-registry'
import { createCliRuntime } from '../src/runtime'

// `auth status` and the Skill tell an agent what Hosted mode can run. Nobody
// writes that list: this test runs every command in Hosted mode, and a command
// that asks gscdump.com is on it. After a new command or operation, write the
// files again with `pnpm --filter @gscdump/cli generate`.

/** They set up the CLI or report on it, so the list says nothing about them. */
const SETUP = new Set(['auth', 'config', 'doctor', 'feedback', 'init', 'login', 'logout', 'mcp', 'papercut', 'profile', 'skill', 'status', 'telemetry'])

/** What a command needs before it asks anybody, when its definition does not say enough. */
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  'annotations update': ['an_1', '--title=Release'],
  // Every operation runs in Hosted mode only. `api.test.ts` calls each one.
  'api': ['partner.sites.indexing.get', '--site=s_site'],
  'indexing batch': ['https://example.com/'],
  'indexing batch-status': ['https://example.com/'],
  'indexing indexnow submit': ['https://example.com/'],
  'indexing inspect': ['https://example.com/', '--yes'],
  'indexing watch add': ['https://example.com/'],
  'indexing watch remove': ['https://example.com/'],
  'inspect': ['https://example.com/'],
  // They read a website, and refuse this address before they connect.
  'sitemaps discover': ['127.0.0.1'],
  'sitemaps urls': ['http://127.0.0.1/sitemap.xml'],
  'sites delete': ['https://example.com/', '--yes'],
  'sites unverify': ['https://example.com/', '--yes'],
  'sql': ['SELECT 1'],
  'store reset': ['--yes'],
  'store rm-site': ['example.com', '--yes'],
}

/** Names that the rule below does not give: a group that Hosted mode runs in part, and one command of a group. */
const RELEASED = ['analyze', 'bing sitemaps submit']

interface Leaf { name: string, args: ArgsDef }

async function resolved<T>(value: unknown): Promise<T> {
  return await (typeof value === 'function' ? value() : value) as T
}

async function commandsUnder(command: CommandDef<any>, name: string): Promise<Leaf[]> {
  const children = name === 'api' ? [] : Object.entries(await resolved<Record<string, unknown> | undefined>(command.subCommands) ?? {})
  return [
    { name, args: await resolved<ArgsDef | undefined>(command.args) ?? {} },
    ...(await Promise.all(children.map(async ([word, child]) => commandsUnder(await resolved(child), `${name} ${word}`)))).flat(),
  ]
}

let configDir: string
beforeEach(async () => {
  configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-hosted-commands-'))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await fs.rm(configDir, { recursive: true, force: true })
})

type Reach = 'hosted' | 'elsewhere' | 'local-mode' | 'store' | 'refused' | 'nothing' | 'unknown'

/** Where one command goes in Hosted mode. */
async function reachOf({ name, args }: Leaf): Promise<Reach> {
  const hosts: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    hosts.push(url.host)
    return url.pathname.endsWith('/cli/me')
      ? Response.json({ user: { publicId: 'u_me', email: 'user@example.com' }, sites: [{ siteId: 's_site', siteUrl: 'sc-domain:example.com' }] })
      : Response.json({ error: { code: 'forbidden', message: 'No.', requestId: 'req_1', retryable: false, details: {} } }, { status: 403 })
  })
  let said = ''
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation((...parts) => {
    said += `${parts.join(' ')}\n`
  })
  const site = 'site' in args && args.site!.type !== 'positional' ? ['--site=s_site'] : []
  const given = NEEDS[name] ?? Object.entries(args).flatMap(([arg, definition]) => !('required' in definition && definition.required)
    ? []
    : definition.type === 'positional' ? ['https://example.com/'] : [`--${arg}=2026-01-01`])
  const exit = await runCli({
    rawArgs: [...name.split(' '), ...site, ...given],
    runtime: createCliRuntime({ configDir, environment: { GSCDUMP_API_KEY: 'gsd_user_x', GSCDUMP_NO_SKILL_CHECK: '1', GSCDUMP_CONFIG_DIR: configDir } }),
  })
  if (hosts.includes('gscdump.com'))
    return 'hosted'
  if (hosts.length || said.includes('not on the public network'))
    return 'elsewhere'
  if (/needs Local mode|Hosted mode never calls Google/.test(said))
    return 'local-mode'
  if (said.includes('Hosted authentication is shared'))
    return 'refused'
  // A bare group shows its help, and a command such as `report list` knows its answer.
  if (exit === 0 || said.includes('No command specified'))
    return 'nothing'
  return /The Store has no|No Store/.test(said) ? 'store' : 'unknown'
}

/** A group stands for its commands, when every one of them that reads something asks gscdump.com. */
function grouped(reach: ReadonlyMap<string, Reach>): string[] {
  const names = [...reach.keys()]
  const under = (group: string) => names.filter(name => name.startsWith(`${group} `)).filter(name => reach.get(name) !== 'nothing')
  const whole = (group: string) => under(group).length > 0 && under(group).every(name => reach.get(name) === 'hosted')
  return names.filter((name) => {
    const parents = name.split(' ').map((_word, index, words) => words.slice(0, index).join(' ')).filter(Boolean)
    return !parents.some(whole) && (whole(name) || reach.get(name) === 'hosted')
  })
}

function listText(names: readonly string[]) {
  return [
    '// Written by test/hosted-commands.test.ts. Run `pnpm --filter @gscdump/cli generate` to write it again.',
    '',
    '/** What Hosted mode can run. Every other Google command needs Local mode. */',
    'export const HOSTED_COMMANDS = [',
    ...names.map(name => `  '${name}',`),
    '] as const',
    '',
  ].join('\n')
}

/** The operations for an agent that has no command for its task. Each row costs tokens, so it says only what a call needs. */
function operationsText(): string {
  const callable = OPERATIONS.filter(isCallable)
  return `<!-- Written by packages/cli/test/hosted-commands.test.ts. Run \`pnpm --filter @gscdump/cli generate\` to write it again. -->

# Hosted API operations

\`gscdump api <operation>\` calls one operation of the hosted API and prints its JSON. It needs Hosted mode.
Use a named command when there is one. Use this table when there is none.

- Run \`gscdump api <operation> --schema\` first. It prints the options, the scopes, and an example.
- Pass \`--site\` for an operation of one Site. The CLI fills in your user ID.
- \`--all\` reads every page of a list that has pages. Each page is one line of JSON.
- An operation that changes something, or that can use something up, needs \`--yes\`. Get the user's consent first.

## Need \`--yes\`

| Operation | What it does | Effect |
| --- | --- | --- |
${callable.filter(needsYes).map(operation => `| \`${operation.id}\` | ${operation.docs.summary} | ${effectOf(operation)} |`).join('\n')}

## Reads

They change nothing.

| Operation | What it does |
| --- | --- |
${callable.filter(operation => !needsYes(operation)).map(operation => `| \`${operation.id}\` | ${operation.docs.summary} |`).join('\n')}
`
}

describe('what Hosted mode can run', () => {
  it('is every command that asks gscdump.com', async () => {
    // A command that waits for a person or for a pipe would never end here.
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from([]) as never)
    const commands = (await Promise.all(Object.entries(CLI_SUBCOMMANDS)
      .filter(([name]) => !SETUP.has(name))
      .map(([name, command]) => commandsUnder(command, name)))).flat()
    const reach = new Map<string, Reach>()
    for (const command of commands)
      reach.set(command.name, await reachOf(command))
    // Give a new command what it needs in NEEDS, so that it shows where it goes.
    expect([...reach].filter(([, where]) => where === 'unknown').map(([name]) => name)).toEqual([])
    // Scripts read these two names of earlier releases from `auth status --json`.
    const names = [...grouped(reach), ...RELEASED]
    await expect(listText(names)).toMatchFileSnapshot('../src/hosted-commands.generated.ts')

    const skill = await fs.readFile(fileURLToPath(new URL('../skills/gscdump/SKILL.md', import.meta.url)), 'utf8')
    const sentence = /Hosted mode can run these commands: ([\s\S]+?)\.\n/.exec(skill)![1]!
    expect([...sentence.matchAll(/`([^`]+)`/g)].map(match => match[1]!).toSorted()).toEqual(names.toSorted())
  }, 60_000)

  it('has every operation of the API in the Skill, with what it can use up', async () => {
    await expect(operationsText()).toMatchFileSnapshot('../skills/gscdump/references/hosted-api.md')
  })
})
