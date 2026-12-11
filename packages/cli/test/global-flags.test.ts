import type { CliRuntime } from '../src/cli'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCliRuntime, runCli } from '../src/cli'

const run = vi.hoisted(() => vi.fn())
vi.mock('../src/commands/query', () => ({
  queryCommand: {
    args: { profile: { type: 'boolean' }, quiet: { type: 'boolean' } },
    run,
  },
}))

describe('global CLI flags', () => {
  afterEach(() => vi.clearAllMocks())

  it('preserves query timing and the following boolean flag', async () => {
    const runtime: CliRuntime = createCliRuntime({ environment: {} })
    await runCli({ rawArgs: ['query', '--profile', '--quiet'], runtime })
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ args: expect.objectContaining({ profile: true, quiet: true }) }))
    expect(runtime.activeProfileOverride).toBeNull()
  })

  it('selects an account profile when the global flag has a value', async () => {
    const runtime = createCliRuntime({ environment: {} })
    await runCli({ rawArgs: ['--profile', 'work', 'query', '--quiet'], runtime })
    expect(runtime.activeProfileOverride).toBe('work')
    expect(run).toHaveBeenCalledOnce()
  })

  it.each([
    ['--config-dir'],
    ['--config-dir', '--help'],
    ['--config-dir='],
    ['--profile'],
    ['--profile='],
  ])('rejects a global flag without a value: %j', async (...rawArgs) => {
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.map(String).join(' ')))
    expect(await runCli({ rawArgs, environment: {} })).toBe(1)
    expect(errors.join('\n')).toMatch(/requires a value/)
  })

  it.each([
    ['query', '--quiet=0'],
    ['query', '--quiet=no'],
    ['query', '--no-quiet=true'],
  ])('rejects a boolean flag with a value other than true or false: %j', async (...rawArgs) => {
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.map(String).join(' ')))
    expect(await runCli({ rawArgs, environment: {} })).toBe(1)
    expect(errors.join('\n')).toMatch(/takes no value/)
    expect(run).not.toHaveBeenCalled()
  })

  it('accepts an explicit true or false on a boolean flag', async () => {
    await runCli({ rawArgs: ['query', '--quiet=false'], environment: {} })
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ args: expect.objectContaining({ quiet: false }) }))
  })
})
