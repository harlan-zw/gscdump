import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { printHostedNextSteps, printNextSteps, promptSkillInstall } from '../../src/commands/init'
import { createCliRuntime } from '../../src/runtime'

const prompts = vi.hoisted(() => ({
  confirm: vi.fn(),
  select: vi.fn(),
  text: vi.fn(),
}))

vi.mock('@clack/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@clack/prompts')>()
  return {
    ...actual,
    confirm: prompts.confirm,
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
    prompts.confirm.mockReset()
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

  it('surfaces `gscdump skill install --agent` in Local and Hosted next steps', () => {
    printNextSteps(['sc-domain:example.com'])
    expect(stdout.join('\n')).toContain('gscdump skill install --agent <agent>')

    stdout = []
    printHostedNextSteps()
    expect(stdout.join('\n')).toContain('gscdump skill install --agent <agent>')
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

  it('requires confirmation before overwriting an existing skill directory and defaults to No', async () => {
    const existingDir = path.join(home, '.cursor', 'skills', 'gscdump')
    await fs.mkdir(existingDir, { recursive: true })
    await fs.writeFile(path.join(existingDir, 'SKILL.md'), 'custom local edits')
    prompts.select.mockResolvedValue('cursor')
    prompts.confirm.mockResolvedValue(false)

    const declined = await promptSkillInstall({}, makeRuntime(), home)

    expect(declined).toBe(false)
    expect(prompts.confirm).toHaveBeenCalledWith(expect.objectContaining({
      initialValue: false,
      message: expect.stringContaining('overwrites'),
    }))
    expect(await fs.readFile(path.join(existingDir, 'SKILL.md'), 'utf8')).toBe('custom local edits')

    prompts.confirm.mockResolvedValue(true)
    const accepted = await promptSkillInstall({}, makeRuntime(), home)

    expect(accepted).toBe(true)
    expect(await fs.readFile(path.join(existingDir, 'SKILL.md'), 'utf8')).toMatch(/^---\nname: gscdump\n/)
  })

  it('offers skill install on Local env-token, service-account, and already-configured shortcuts in a TTY', async () => {
    // 1. Environment token shortcut (GSC_ACCESS_TOKEN)
    prompts.select.mockResolvedValue('skip')
    await expect(runCli({
      rawArgs: ['init', '--mode', 'local'],
      runtime: makeRuntime({ GSC_ACCESS_TOKEN: 'ya29.test' }),
      loadEnv: false,
    })).resolves.toBe(0)
    expect(prompts.select).toHaveBeenCalledTimes(1)

    // 2. Service-account shortcut
    prompts.select.mockReset()
    prompts.select.mockResolvedValue('skip')
    const saPath = path.join(home, 'sa.json')
    await fs.writeFile(saPath, JSON.stringify({
      type: 'service_account',
      client_email: 'bot@example.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
    }))
    await expect(runCli({
      rawArgs: ['init', '--mode', 'local'],
      runtime: makeRuntime({ GOOGLE_APPLICATION_CREDENTIALS: saPath }),
      loadEnv: false,
    })).resolves.toBe(0)
    expect(prompts.select).toHaveBeenCalledTimes(1)

    // 3. Saved OAuth client shortcut (already configured)
    prompts.select.mockReset()
    prompts.select.mockResolvedValue('cursor')
    await fs.writeFile(path.join(configDir, 'config.json'), JSON.stringify({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    }))
    await expect(runCli({
      rawArgs: ['init', '--mode', 'local'],
      runtime: makeRuntime(),
      loadEnv: false,
    })).resolves.toBe(0)
    expect(prompts.select).toHaveBeenCalledTimes(1)
    expect(await fs.readFile(path.join(home, '.cursor', 'skills', 'gscdump', 'SKILL.md'), 'utf8')).toMatch(/^---\nname: gscdump\n/)
  })
})
