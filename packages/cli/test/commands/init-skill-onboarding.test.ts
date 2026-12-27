import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { printHostedNextSteps, printNextSteps, promptSkillInstall } from '../../src/commands/init'
import { createCliRuntime } from '../../src/runtime'

const prompts = vi.hoisted(() => ({
  select: vi.fn(),
  text: vi.fn(),
}))

vi.mock('@clack/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@clack/prompts')>()
  return {
    ...actual,
    select: prompts.select,
    text: prompts.text,
  }
})

describe('init skill onboarding', () => {
  let home: string
  let configDir: string
  let stdout: string[]
  let stderr: string
  const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY')
  const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')

  function setTty(stdin: boolean, stdoutValue: boolean): void {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: stdin })
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutValue })
  }

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-init-skill-'))
    configDir = path.join(home, 'config')
    await fs.mkdir(configDir, { recursive: true })
    stdout = []
    stderr = ''
    prompts.select.mockReset()
    prompts.text.mockReset()
    setTty(true, true)
    vi.spyOn(os, 'homedir').mockReturnValue(home)
    vi.spyOn(process, 'cwd').mockReturnValue(home)
    vi.spyOn(console, 'log').mockImplementation((...values: unknown[]) => {
      stdout.push(values.map(String).join(' '))
    })
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (stdinTTY)
      Object.defineProperty(process.stdin, 'isTTY', stdinTTY)
    else
      Reflect.deleteProperty(process.stdin, 'isTTY')
    if (stdoutTTY)
      Object.defineProperty(process.stdout, 'isTTY', stdoutTTY)
    else
      Reflect.deleteProperty(process.stdout, 'isTTY')
    await fs.rm(home, { recursive: true, force: true })
  })

  function makeRuntime(environment: Record<string, string> = {}) {
    const runtime = createCliRuntime({
      configDir,
      environment: { GSCDUMP_CONFIG_DIR: configDir, ...environment },
      stderr: {
        write: (chunk: string) => {
          stderr += chunk
          return true
        },
      } as unknown as NodeJS.WriteStream,
    })
    runtime.logger.level = 3
    return runtime
  }

  it('surfaces `gscdump skill install` in Local and Hosted next steps', () => {
    printNextSteps(['sc-domain:example.com'])
    expect(stdout.join('\n')).toContain('gscdump skill install')

    stdout = []
    printHostedNextSteps()
    expect(stdout.join('\n')).toContain('gscdump skill install')
  })

  it('installs the selected skill when prompted interactively', async () => {
    prompts.select.mockResolvedValue('cursor')

    const installed = await promptSkillInstall({}, makeRuntime(), home)

    expect(installed).toBe(true)
    const content = await fs.readFile(path.join(home, '.cursor', 'skills', 'gscdump', 'SKILL.md'), 'utf8')
    expect(content).toMatch(/^---\nname: gscdump\n/)
  })

  it('skips cleanly when the user declines the skill install prompt', async () => {
    prompts.select.mockResolvedValue('skip')

    const installed = await promptSkillInstall({}, makeRuntime(), home)

    expect(installed).toBe(false)
    await expect(fs.stat(path.join(home, '.claude', 'skills', 'gscdump'))).rejects.toThrow()
  })

  it.each([
    ['--json', { json: true }, {}, true],
    ['--quiet', { quiet: true }, {}, true],
    ['CI environment', {}, { CI: 'true' }, true],
    ['non-TTY', {}, {}, false],
  ] as const)('never prompts for skill install under %s', async (_label, args, env, tty) => {
    setTty(tty, tty)
    const installed = await promptSkillInstall(args, makeRuntime(env), home)

    expect(installed).toBe(false)
    expect(prompts.select).not.toHaveBeenCalled()
  })

  it('offers interactive skill install during Hosted init and skips it with --json', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      user: { publicId: 'u_1', email: 'dev@example.com' },
      sites: [{ siteId: 's_1', siteUrl: 'sc-domain:example.com' }],
    })))

    prompts.select.mockResolvedValue('agents')
    await expect(runCli({
      rawArgs: ['init', '--mode', 'hosted'],
      runtime: makeRuntime({ GSCDUMP_API_KEY: 'gsd_user_test' }),
      loadEnv: false,
    })).resolves.toBe(0)

    expect(prompts.select).toHaveBeenCalledTimes(1)
    const content = await fs.readFile(path.join(home, '.agents', 'skills', 'gscdump', 'SKILL.md'), 'utf8')
    expect(content).toMatch(/^---\nname: gscdump\n/)
    expect(stderr).toContain('Installed the gscdump skill for agents at ~/.agents/skills/gscdump')
    expect(stdout.join('\n')).toContain('gscdump sites')

    prompts.select.mockReset()
    stdout = []
    await expect(runCli({
      rawArgs: ['init', '--mode', 'hosted', '--json'],
      runtime: makeRuntime({ GSCDUMP_API_KEY: 'gsd_user_test' }),
      loadEnv: false,
    })).resolves.toBe(0)

    expect(prompts.select).not.toHaveBeenCalled()
  })
})
