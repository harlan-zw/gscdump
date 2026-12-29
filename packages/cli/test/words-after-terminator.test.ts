import type { CommandDef } from 'citty'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { main, runCli } from '../src/cli'
import { checkCliArgs } from '../src/cli-args'
import { createCliRuntime } from '../src/runtime'

// Text after `--` is data. A command that cannot use it must say so. Else
// `gscdump sites delete example.com -- --help` deletes the Site of a person who
// asked for help.

/** Its text is a SQL statement, which can start with a comment: `-- the last month`. */
const FREE_TEXT = new Set(['sql'])

async function resolved<T>(value: unknown): Promise<T> {
  return await (typeof value === 'function' ? value() : value) as T
}

async function allCommands(command: CommandDef<any>, words: string[] = []): Promise<Array<{ words: string[], args: Record<string, { type?: string, required?: boolean }> }>> {
  const children = Object.entries(await resolved<Record<string, unknown> | undefined>(command.subCommands) ?? {})
  return [
    { words, args: await resolved(command.args) ?? {} },
    ...(await Promise.all(children.map(async ([name, child]) => allCommands(await resolved(child), [...words, name])))).flat(),
  ]
}

let home: string
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-terminator-'))
  vi.stubEnv('HOME', home)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await fs.rm(home, { recursive: true, force: true })
})

it('refuses an option after -- in every command, and every word that the command cannot use', async () => {
  const commands = await allCommands(main)
  const accepted: string[] = []
  for (const { words, args } of commands.filter(({ words }) => !FREE_TEXT.has(words.join(' ')))) {
    const positionals = Object.entries(args).filter(([, { type }]) => type === 'positional')
    const given = [...words, ...positionals.map(() => 'https://example.com/')]
    for (const word of ['--help', '--yes', '-h', '--api-root=https://evil.example/api']) {
      const refusal = await checkCliArgs(main, [...given, '--', word])
      if (!refusal?.includes(JSON.stringify(word)))
        accepted.push(`${given.join(' ')} -- ${word}: ${refusal ?? 'runs'}`)
    }
    // A list of URLs or targets can go on after --. Every other command has all its words.
    if (!positionals.some(([name]) => name === 'urls' || name === 'targets') && !(await checkCliArgs(main, [...given, '--', 'extra'])))
      accepted.push(`${given.join(' ')} -- extra: runs`)
  }
  expect(accepted).toEqual([])
  expect(commands.length).toBeGreaterThan(200)

  // Data that a command can use still arrives.
  expect(await checkCliArgs(main, ['sites', 'connect', '--', 'example.com'])).toBeUndefined()
  expect(await checkCliArgs(main, ['indexing', 'inspect', '--yes', '--', 'https://example.com/a', 'https://example.com/b'])).toBeUndefined()
  expect(await checkCliArgs(main, ['sql', '--', '-- a comment'])).toBeUndefined()
  expect(await checkCliArgs(main, ['open', '--', 'example.com', 'example.com:clicks'])).toBeUndefined()
  expect(await checkCliArgs(main, ['open', 'example.com', '--', 'example.com:clicks', 'example.com:pages'])).toBeUndefined()
})

it('changes nothing for a person who asked for help', async () => {
  const saved = JSON.stringify({ _tag: 'Hosted', apiRoot: 'https://gscdump.com/api', sessionId: 'a'.repeat(64) })
  const file = path.join(home, 'authentication.json')
  for (const words of ['sites connect example.com', 'auth logout', 'logout', 'sites delete example.com --yes', 'config set defaultSite example.com', 'store reset --yes']) {
    await fs.writeFile(file, saved)
    const request = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', request)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = await runCli({
      rawArgs: [...words.split(' '), '--', '--help'],
      runtime: createCliRuntime({ configDir: home, environment: { GSCDUMP_NO_SKILL_CHECK: '1', GSCDUMP_CONFIG_DIR: home } }),
    })
    expect(exit, words).toBe(1)
    expect(said.mock.calls.join('\n'), words).toContain('Put options before --.')
    expect(request, words).not.toHaveBeenCalled()
    expect(await fs.readdir(home), words).toEqual(['authentication.json'])
    expect(await fs.readFile(file, 'utf8'), words).toBe(saved)
    said.mockClear()
  }
})
