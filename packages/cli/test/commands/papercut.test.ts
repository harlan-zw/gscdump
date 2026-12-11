import type { CliRuntime } from '../../src/runtime'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { createCliRuntime } from '../../src/runtime'

describe('papercut and feedback commands', () => {
  let runtime: CliRuntime
  let stdout: string[]
  let stderr: string
  let requests: Array<{ url: string, body: unknown }>

  beforeEach(async () => {
    const configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-papercut-cmd-'))
    stdout = []
    stderr = ''
    requests = []
    runtime = createCliRuntime({
      configDir,
      environment: {
        GSCDUMP_CONFIG_DIR: configDir,
        GSCDUMP_NO_SKILL_CHECK: '1',
        GSCDUMP_API_ROOT: 'https://staging.gscdump.com/api',
      },
      stderr: {
        write: (chunk: string) => {
          stderr += chunk
          return true
        },
      } as unknown as NodeJS.WriteStream,
    })
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation((...args) => {
      stderr += `${args.join(' ')}\n`
    })
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`)
    }) as never)
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return Response.json({ id: 'fb_42', status: 'new' })
    }))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await fs.rm(runtime.configDir, { recursive: true, force: true })
  })

  const run = (rawArgs: string[]) => runCli({ rawArgs, runtime })

  it.each([
    ['papercut', ['papercut']],
    ['feedback', ['feedback']],
    ['feedback submit', ['feedback', 'submit']],
  ])('%s submits once to GSCDUMP_API_ROOT and prints the JSON receipt', async (_label, prefix) => {
    const code = await run([
      ...prefix,
      '--command',
      'report triage',
      '--comment',
      'Agent report by Codex. Expected flag in help.',
      '--agent',
      'Codex',
      '--yes',
      '--json',
    ])

    expect(code).toBe(0)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe('https://staging.gscdump.com/api/cli/papercuts')
    expect(requests[0]!.body).toMatchObject({
      command: 'report triage',
      comment: 'Agent report by Codex. Expected flag in help.',
      agent: 'Codex',
      intent: 'bug',
    })
    expect(JSON.parse(stdout.join('\n'))).toEqual({ id: 'fb_42', status: 'new' })
  })

  it.each([
    ['papercut', ['papercut']],
    ['feedback', ['feedback']],
    ['feedback submit', ['feedback', 'submit']],
  ])('%s --json prints a USAGE JSON error when required fields are missing', async (_label, prefix) => {
    const code = await run([...prefix, '--json'])

    expect(code).toBe(1)
    expect(requests).toHaveLength(0)
    const parsed = JSON.parse(stdout.join('\n'))
    expect(parsed.error).toMatchObject({ code: 'USAGE', nextCommand: null })
    expect(parsed.error.message).toContain('Invalid papercut:')
    expect(stderr).toContain('Invalid papercut:')
  })

  it.each([
    ['papercut', ['papercut']],
    ['feedback', ['feedback']],
    ['feedback submit', ['feedback', 'submit']],
  ])('%s --json prints a USAGE JSON error when --yes is omitted', async (_label, prefix) => {
    const code = await run([
      ...prefix,
      '--command',
      'sync',
      '--comment',
      'Agent report by Codex. Missing confirmation flag.',
      '--agent',
      'Codex',
      '--json',
    ])

    expect(code).toBe(1)
    expect(requests).toHaveLength(0)
    expect(JSON.parse(stdout.join('\n'))).toEqual({
      error: {
        code: 'USAGE',
        message: 'Pass --yes to submit without a prompt.',
        nextCommand: null,
      },
    })
  })

  it('keeps stdout empty when papercut fails without --json', async () => {
    const code = await run(['feedback'])

    expect(code).toBe(1)
    expect(stdout).toEqual([])
    expect(stderr).toContain('Invalid papercut:')
  })
})
