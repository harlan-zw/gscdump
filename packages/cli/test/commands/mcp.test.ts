import { runCommand } from 'citty'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpCommand } from '../../src/commands/mcp'

const mocks = vi.hoisted(() => ({
  resolveAuthentication: vi.fn(),
  resolveBYOK: vi.fn(() => null),
  resolveAuth: vi.fn(),
  resolveServiceAccount: vi.fn(() => Promise.resolve(null)),
  loadTokens: vi.fn(),
  loadConfig: vi.fn(),
  createGscMcpServer: vi.fn(),
  serverConnect: vi.fn(),
}))

vi.mock('../../src/auth-state', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/auth-state')>(),
  resolveAuthentication: mocks.resolveAuthentication,
}))

vi.mock('../../src/auth', () => ({
  resolveBYOK: mocks.resolveBYOK,
  resolveAuth: mocks.resolveAuth,
  resolveServiceAccount: mocks.resolveServiceAccount,
  loadTokens: mocks.loadTokens,
  probeAuth: async () => {
    if ((await mocks.resolveAuthentication())._tag === 'Hosted')
      return 'hosted'
    return mocks.resolveBYOK() || await mocks.resolveServiceAccount() || await mocks.loadTokens() ? 'google' : 'none'
  },
}))

vi.mock('../../src/config', () => ({
  loadConfig: mocks.loadConfig,
  loadResolvedConfig: async () => ({ config: await mocks.loadConfig() ?? {}, dataDir: '/tmp/gscdump-mcp-test' }),
}))

vi.mock('../../src/utils', () => ({
  VERSION: '1.0.0',
}))

vi.mock('../../src/mcp/server', () => ({
  createGscMcpServer: (...args: unknown[]) => {
    mocks.createGscMcpServer(...args)
    return { connect: mocks.serverConnect }
  },
}))

vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
  StdioServerTransport: class {},
}))

describe('mcp command', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>
  let stderrSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveAuthentication.mockResolvedValue({ _tag: 'Local' })
    mocks.resolveServiceAccount.mockResolvedValue(null)
    mocks.resolveAuth.mockResolvedValue('resolved-auth')
    mocks.serverConnect.mockResolvedValue(undefined)
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`__exit_${code}__`)
    }) as never)
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    exitSpy.mockRestore()
    stderrSpy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('has correct metadata', () => {
    expect(mcpCommand.meta?.name).toBe('mcp')
    expect(mcpCommand.meta?.description).toContain('MCP')
  })

  it('starts the MCP server when environment credentials are set', async () => {
    mocks.resolveBYOK.mockReturnValue('token-abc')

    await mcpCommand.run!({ args: {}, rawArgs: [], cmd: mcpCommand } as any)

    expect(exitSpy).not.toHaveBeenCalled()
    expect(mocks.createGscMcpServer).toHaveBeenCalledWith(expect.objectContaining({
      name: 'gscdump',
      version: '1.0.0',
    }))
    const options = mocks.createGscMcpServer.mock.calls[0]![0] as { getContext: () => Promise<unknown> }
    await expect(options.getContext()).resolves.toMatchObject({ auth: 'resolved-auth' })
    expect(mocks.resolveAuth).toHaveBeenCalledWith(expect.objectContaining({ interactive: false }))
    expect(mocks.serverConnect).toHaveBeenCalled()
  })

  it('keeps write tools off unless --allow-writes is set', async () => {
    mocks.resolveBYOK.mockReturnValue('token-abc')

    await mcpCommand.run!({ args: {}, rawArgs: [], cmd: mcpCommand } as any)
    await mcpCommand.run!({ args: { 'allow-writes': true }, rawArgs: ['--allow-writes'], cmd: mcpCommand } as any)

    expect(mcpCommand.args).toHaveProperty('allow-writes')
    expect(mocks.createGscMcpServer.mock.calls[0]![0]).toMatchObject({ allowWrites: false })
    expect(mocks.createGscMcpServer.mock.calls[1]![0]).toMatchObject({ allowWrites: true })
  })

  it.each([
    [['--allow-writes', 'false']],
    [['--allow-writes=0']],
    [['--allow-writes=no']],
    [['--allowWrites=0']],
    [['--allowWrites=no']],
    [['--no-allow-writes=true']],
    [['--no-allowWrites=false']],
    [['--allow-writes', '--allowWrites=false']],
    [['--allowWrites', '--allow-writes=false']],
    [['--allow-writes', '--no-allow-writes']],
    [['--no-allowWrites', '--allow-writes=true']],
    [['--allow-writes=false', '--allow-writes']],
    [['extra']],
  ])('refuses ambiguous MCP arguments %j before it starts', async (rawArgs) => {
    mocks.resolveBYOK.mockReturnValue('token-abc')
    await expect(runCommand(mcpCommand, { rawArgs })).rejects.toThrow('gscdump mcp')
    expect(mocks.createGscMcpServer).not.toHaveBeenCalled()
  })

  it.each([
    [['--allow-writes'], true],
    [['--allow-writes=true'], true],
    [['--allow-writes=false'], false],
    [['--no-allow-writes'], false],
    [['--allowWrites'], true],
    [['--allowWrites=false'], false],
    [['--allow-writes', '--allowWrites=true'], true],
    [['--no-allow-writes', '--allowWrites=false'], false],
    [[], false],
  ])('reads %j as allowWrites %s', async (rawArgs, allowWrites) => {
    mocks.resolveBYOK.mockReturnValue('token-abc')
    await runCommand(mcpCommand, { rawArgs })
    expect(mocks.createGscMcpServer.mock.calls[0]![0]).toMatchObject({ allowWrites })
  })

  it('starts the MCP server when service-account auth is configured', async () => {
    mocks.resolveServiceAccount.mockResolvedValue({ email: 'service@example.com' })
    mocks.resolveBYOK.mockReturnValue(null)

    await mcpCommand.run!({ args: {}, rawArgs: [], cmd: mcpCommand } as any)

    expect(exitSpy).not.toHaveBeenCalled()
    expect(mocks.createGscMcpServer).toHaveBeenCalled()
    expect(mocks.loadConfig).not.toHaveBeenCalled()
    expect(mocks.loadTokens).not.toHaveBeenCalled()
  })

  it('starts the MCP server when saved tokens exist', async () => {
    mocks.resolveBYOK.mockReturnValue(null)
    mocks.loadConfig.mockResolvedValue({ clientId: 'x', clientSecret: 'y' })
    mocks.loadTokens.mockResolvedValue({ access_token: 't' })

    await mcpCommand.run!({ args: {}, rawArgs: [], cmd: mcpCommand } as any)

    expect(exitSpy).not.toHaveBeenCalled()
    expect(mocks.createGscMcpServer).toHaveBeenCalled()
    expect(mocks.serverConnect).toHaveBeenCalled()
  })

  it('refuses later tools with the gscdump.com MCP server after the saved mode changes to Hosted', async () => {
    mocks.resolveBYOK.mockReturnValue('local-google-token')
    await mcpCommand.run!({ args: {}, rawArgs: [], cmd: mcpCommand } as any)
    const options = mocks.createGscMcpServer.mock.calls[0]![0] as { getContext: () => Promise<unknown> }
    mocks.resolveAuthentication.mockResolvedValue({ _tag: 'Hosted', apiRoot: 'https://gscdump.com/api', apiKey: 'gsd_user_changed' })
    vi.stubGlobal('fetch', vi.fn())
    await expect(options.getContext()).rejects.toThrow('https://gscdump.com/mcp')
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.resolveAuth).not.toHaveBeenCalled()
  })
})
