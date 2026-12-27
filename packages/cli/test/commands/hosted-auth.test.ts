import type { CliRuntime } from '../../src/runtime'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveAuthentication, saveAuthentication } from '../../src/auth-state'
import { saveBingCredentials } from '../../src/bing-auth'
import { authCommand } from '../../src/commands/auth'
import { createCliRuntime, runWithCliRuntime } from '../../src/runtime'

vi.mock('../../src/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/auth')>(),
  getAuth: vi.fn().mockRejectedValue(new Error('Local login failed')),
}))

let runtime: CliRuntime
const hosted = { _tag: 'Hosted', apiRoot: 'https://gscdump.com/api', apiKey: 'gsd_user_saved' } as const
beforeEach(async () => {
  runtime = createCliRuntime({ configDir: await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-hosted-auth-')), environment: {} })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ user: { publicId: 'user-1', email: 'user@example.com' }, sites: [] })))
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await fs.rm(runtime.configDir, { recursive: true, force: true })
})

async function run(name: 'login' | 'status' | 'logout', args: Record<string, unknown>) {
  const command = authCommand.subCommands![name]
  await runWithCliRuntime(runtime, () => command.run!({ args, rawArgs: [], cmd: command }))
}

it('validates Hosted credentials and persists the shared authenticated state', async () => {
  await run('login', { 'mode': 'hosted', 'api-key': hosted.apiKey, 'quiet': true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual(hosted)
  expect(fetch).toHaveBeenCalledWith('https://gscdump.com/api/cli/me', expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': hosted.apiKey }) }))
})

it('saves a browser-authorized CLI session and revokes it on logout', async () => {
  const sessionId = 'a'.repeat(64)
  vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/auth/init')) {
      expect(url.pathname).not.toContain('refresh')
      return Response.json({ code: `S-${'A'.repeat(20)}`, expiresIn: 600 })
    }
    if (url.pathname.endsWith('/cli/auth/poll'))
      return Response.json({ status: 'complete', sessionId })
    if (url.pathname.endsWith('/cli/me'))
      return Response.json({ user: { publicId: 'u_01', email: 'user@example.com' }, sites: [] })
    if (url.pathname.endsWith('/cli/auth/logout'))
      return Response.json({ success: true })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })
  await run('login', { mode: 'hosted', browser: false, quiet: true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId })
  expect(fetch).toHaveBeenCalledWith('https://gscdump.com/api/cli/me', expect.objectContaining({ headers: expect.objectContaining({ 'x-cli-session': sessionId }) }))
  await run('logout', { quiet: true })
  expect(fetch).toHaveBeenCalledWith('https://gscdump.com/api/cli/auth/logout', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-cli-session': sessionId }) }))
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Local' })
})

it('preserves working Hosted mode after a failed Hosted login', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  vi.mocked(fetch).mockResolvedValue(Response.json({}, { status: 401 }))
  await expect(run('login', { 'mode': 'hosted', 'api-key': 'gsd_user_rejected', 'quiet': true })).rejects.toThrow()
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual(hosted)
})

it('reports the Hosted account and commands without token details', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  await run('status', { json: true })
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result).toMatchObject({ authenticated: true, mode: 'hosted', account: 'user@example.com' })
  expect(result.commands).toContain('query')
  expect(result.commands).toContain('bing login')
  expect(result.commands).not.toContain('sync')
  expect(JSON.stringify(result)).not.toContain(hosted.apiKey)
})

it('reports hosted sync progress for each registered Site', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/me'))
      return Response.json({ user: { publicId: 'user-1', email: 'user@example.com' }, sites: [{ siteId: 's_1', siteUrl: 'sc-domain:example.com', syncStatus: 'syncing', syncProgress: { completed: 41, total: 90, percent: 45.5 } }] })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })

  await run('status', { json: true })
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result.hostedSync).toEqual([{ siteUrl: 'sc-domain:example.com', syncStatus: 'syncing', syncProgress: { completed: 41, total: 90, percent: 45.5 }, oldestDateSynced: null, newestDateSynced: null }])

  await run('status', {})
  expect(vi.mocked(console.log).mock.calls.map(call => String(call[0]))).toContain('    sc-domain:example.com  syncing: 41 of 90 days (46%)')
})

it('reports a failed Hosted status instead of rejecting when the hosted API fails', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/me'))
      return Response.json({ error: { code: 'internal', message: 'Hosted failure.', requestId: 'req_down', retryable: true, details: {} } }, { status: 500 })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })
  const warn = vi.spyOn(runtime.logger, 'warn')

  const jsonRun = runWithCliRuntime(runtime, () => run('status', { json: true }))
  await expect(jsonRun.then(() => 'resolved' as const)).resolves.toBe('resolved')
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  // A failing host says nothing about the credentials.
  expect(result).toMatchObject({ authenticated: null, mode: 'hosted', apiRoot: hosted.apiRoot })
  expect(result.error).toContain('500')
  expect(JSON.stringify(result)).not.toContain(hosted.apiKey)

  const humanRun = runWithCliRuntime(runtime, () => run('status', {}))
  await expect(humanRun.then(() => 'resolved' as const)).resolves.toBe('resolved')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('500'))
})

it.each<[string, () => Promise<Response>, string]>([
  ['the network is down', async () => { throw Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND gscdump.com') }) }, 'ENOTFOUND'],
  ['gscdump.com does not answer in time', async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }, 'timeout'],
])('does not call the saved credentials wrong when %s', async (_case, answer, reason) => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  vi.mocked(fetch).mockImplementation(answer)
  await runWithCliRuntime(runtime, () => run('status', { json: true }))
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result).toMatchObject({ authenticated: null, mode: 'hosted', apiRoot: hosted.apiRoot })
  expect(result.error).toContain(reason)

  const info = vi.spyOn(runtime.logger, 'info')
  await runWithCliRuntime(runtime, () => run('status', {}))
  expect(info).toHaveBeenCalledWith('gscdump.com did not check your credentials. Check your connection, then run `gscdump auth status` again.')
  expect(info).not.toHaveBeenCalledWith(expect.stringContaining('auth login'))
})

it.each([401, 403])('reports refused Hosted credentials as not authenticated after HTTP %i', async (status) => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: { code: 'unauthorized' } }, { status }))
  await runWithCliRuntime(runtime, () => run('status', { json: true }))
  expect(JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])).toMatchObject({ authenticated: false, mode: 'hosted' })
})

it('claims nothing about local Bing credentials when Bing does not answer', async () => {
  runtime.environment.BING_API_KEY = 'bing-unchecked-secret'
  vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'))
  await run('status', { json: true })
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result).toMatchObject({ authenticated: null, googleAuthenticated: false, bing: { configured: true, authenticated: null } })
})

it('clears shared authentication on logout', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  await run('logout', { quiet: true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Local' })
})

it('clears saved credentials when Hosted session revocation fails', async () => {
  const sessionId = 'b'.repeat(64)
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId }))
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: { code: 'unauthorized' } }, { status: 401 }))
  await run('logout', { quiet: true })
  expect(fetch).toHaveBeenCalledWith('https://gscdump.com/api/cli/auth/logout', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-cli-session': sessionId }) }))
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Local' })
})

it('clears local state when saved authentication is corrupt', async () => {
  await fs.writeFile(path.join(runtime.configDir, 'authentication.json'), '{oops', { mode: 0o600 })
  await run('logout', { quiet: true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Local' })
})

it('allows a trailing slash on GSCDUMP_API_ROOT for browser Hosted login', async () => {
  const sessionId = 'c'.repeat(64)
  runtime.environment.GSCDUMP_API_ROOT = 'https://gscdump.com/api/'
  vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/auth/init')) {
      expect(url.pathname).not.toContain('refresh')
      return Response.json({ code: `S-${'A'.repeat(20)}`, expiresIn: 600 })
    }
    if (url.pathname.endsWith('/cli/auth/poll'))
      return Response.json({ status: 'complete', sessionId })
    if (url.pathname.endsWith('/cli/me'))
      return Response.json({ user: { publicId: 'u_01', email: 'user@example.com' }, sites: [] })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })
  await run('login', { mode: 'hosted', browser: false, quiet: true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: 'https://gscdump.com/api', sessionId })
})

it('rejects unsafe Hosted API roots before sending an API key', async () => {
  await expect(run('login', { 'mode': 'hosted', 'api-key': hosted.apiKey, 'api-root': 'http://example.com/api', 'quiet': true })).rejects.toThrow('Invalid Hosted credentials')
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps Hosted mode when Local login fails', async () => {
  await runWithCliRuntime(runtime, () => saveAuthentication(hosted))
  await expect(run('login', { mode: 'local', quiet: true })).rejects.toThrow()
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual(hosted)
})

it('reports a local Bing login when Google credentials are missing', async () => {
  await runWithCliRuntime(runtime, () => saveBingCredentials({ _tag: 'ApiKey', apiKey: 'bing-saved-secret' }))
  vi.mocked(fetch).mockResolvedValue(Response.json({ d: [] }))
  await run('status', { json: true })
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result).toMatchObject({ authenticated: true, mode: 'local', googleAuthenticated: false, bing: { authenticated: true, source: 'ApiKey' } })
  expect(JSON.stringify(result)).not.toContain('bing-saved-secret')
})

it('reports rejected local Bing credentials without claiming authentication', async () => {
  runtime.environment.BING_API_KEY = 'bing-rejected-secret'
  vi.mocked(fetch).mockResolvedValue(Response.json({}, { status: 401 }))
  await run('status', { json: true })
  const result = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(result).toMatchObject({ authenticated: false, bing: { configured: true, authenticated: false } })
})

it('reuses a valid saved Hosted session on the same API root without starting browser login', async () => {
  const sessionId = 'e'.repeat(64)
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId }))
  const fetchMock = vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/me')) {
      return Response.json({
        user: { publicId: 'u_studio', email: 'owner@studio-example.com' },
        sites: [{ siteId: 's_1', siteUrl: 'sc-domain:studio-example.com' }],
      })
    }
    throw new Error(`Unexpected request: ${url.pathname}`)
  })

  await run('login', { 'mode': 'hosted', 'api-root': `${hosted.apiRoot}/`, 'browser': false, 'json': true })
  const json = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(json).toMatchObject({
    authenticated: true,
    reused: true,
    mode: 'hosted',
    account: 'owner@studio-example.com',
    apiRoot: hosted.apiRoot,
  })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledWith('https://gscdump.com/api/cli/me', expect.objectContaining({ headers: expect.objectContaining({ 'x-cli-session': sessionId }) }))
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId })

  const success = vi.spyOn(runtime.logger, 'success')
  const info = vi.spyOn(runtime.logger, 'info')
  await run('login', { browser: false })
  expect(success).toHaveBeenCalledWith('Already signed in as owner@studio-example.com (Hosted mode). Pass --force to re-authenticate.')
  expect(info).toHaveBeenCalledWith(expect.stringContaining('gscdump sites'))
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

it('suggests --api-key when reusing a saved Hosted API key and sanitizes account email in logs', async () => {
  const customRoot = 'https://staging.studio-example.com/api'
  const apiKey = 'gsd_user_staging_key'
  const taintedEmail = 'owner@studio-example.com\n\x1B[31mInjected\x1B[0m'
  vi.mocked(fetch).mockImplementation(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input)
    const headers = init?.headers as Record<string, string> | undefined
    if (url.href === `${customRoot}/cli/me` && headers?.['x-api-key'] === apiKey)
      return Response.json({ user: { publicId: 'u_studio', email: taintedEmail }, sites: [] })
    throw new Error(`Unexpected request: ${url.href}`)
  })

  const success = vi.spyOn(runtime.logger, 'success')
  await run('login', { 'mode': 'hosted', 'api-root': customRoot, 'api-key': apiKey })
  expect(success).toHaveBeenLastCalledWith('Hosted mode saved for owner@studio-example.com Injected')

  await run('login', { 'mode': 'hosted', 'api-root': customRoot })
  expect(success).toHaveBeenLastCalledWith('Already signed in as owner@studio-example.com Injected (Hosted mode). Pass --api-key to replace it.')
})

it.each([401, 403])('falls through to fresh browser login when a saved Hosted session is rejected with HTTP %i', async (status) => {
  const expiredSessionId = '1'.repeat(64)
  const freshSessionId = '2'.repeat(64)
  const requestOrder: string[] = []
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId: expiredSessionId }))
  vi.mocked(fetch).mockImplementation(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input)
    const headers = init?.headers as Record<string, string> | undefined
    requestOrder.push(`${url.pathname}:${headers?.['x-cli-session'] ?? 'none'}`)
    if (url.pathname.endsWith('/cli/me') && headers?.['x-cli-session'] === expiredSessionId)
      return Response.json({ statusCode: status, data: { details: { reason: 'session_expired' } } }, { status })
    if (url.pathname.endsWith('/cli/auth/init'))
      return Response.json({ code: `S-${'B'.repeat(20)}`, expiresIn: 600 })
    if (url.pathname.endsWith('/cli/auth/poll'))
      return Response.json({ status: 'complete', sessionId: freshSessionId })
    if (url.pathname.endsWith('/cli/me') && headers?.['x-cli-session'] === freshSessionId)
      return Response.json({ user: { publicId: 'u_studio', email: 'owner@studio-example.com' }, sites: [] })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })

  await run('login', { mode: 'hosted', browser: false, json: true })
  const json = JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0])
  expect(json).toMatchObject({ authenticated: true, mode: 'hosted', account: 'owner@studio-example.com' })
  expect(json.reused).toBeUndefined()
  expect(requestOrder).toEqual([
    `/api/cli/me:${expiredSessionId}`,
    '/api/cli/auth/init:none',
    '/api/cli/auth/poll:none',
    `/api/cli/me:${freshSessionId}`,
  ])
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId: freshSessionId })
})

it('does not swallow transient server failures when verifying a saved Hosted session', async () => {
  const sessionId = '3'.repeat(64)
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId }))
  const fetchMock = vi.mocked(fetch).mockImplementation(async (input: string | URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/cli/me'))
      return Response.json({ error: { message: 'Hosted outage' } }, { status: 500 })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })

  await expect(run('login', { mode: 'hosted', browser: false, quiet: true })).rejects.toThrow('500')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId })
})

it('bypasses a valid saved Hosted session when --force is passed', async () => {
  const oldSessionId = '4'.repeat(64)
  const freshSessionId = '5'.repeat(64)
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId: oldSessionId }))
  vi.mocked(fetch).mockImplementation(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input)
    const headers = init?.headers as Record<string, string> | undefined
    if (url.pathname.endsWith('/cli/auth/init'))
      return Response.json({ code: `S-${'C'.repeat(20)}`, expiresIn: 600 })
    if (url.pathname.endsWith('/cli/auth/poll'))
      return Response.json({ status: 'complete', sessionId: freshSessionId })
    if (url.pathname.endsWith('/cli/me') && headers?.['x-cli-session'] === freshSessionId)
      return Response.json({ user: { publicId: 'u_studio', email: 'owner@studio-example.com' }, sites: [] })
    throw new Error(`Unexpected request: ${url.pathname} (session=${headers?.['x-cli-session']})`)
  })

  await run('login', { mode: 'hosted', force: true, browser: false, quiet: true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId: freshSessionId })
})

it('bypasses a saved Hosted session when --api-key or a different --api-root is supplied', async () => {
  const sessionId = '6'.repeat(64)
  await runWithCliRuntime(runtime, () => saveAuthentication({ _tag: 'Hosted', apiRoot: hosted.apiRoot, sessionId }))

  // Different --api-root without --api-key must not reuse gscdump.com credentials
  await expect(run('login', { 'mode': 'hosted', 'api-root': 'https://staging.studio-example.com/api', 'browser': false, 'quiet': true })).rejects.toThrow('Supply --api-key for a custom API root')

  // Explicit --api-key with custom --api-root authenticates fresh against that root
  const customRoot = 'https://staging.studio-example.com/api'
  const explicitKey = 'gsd_user_explicit_key'
  vi.mocked(fetch).mockImplementation(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input)
    const headers = init?.headers as Record<string, string> | undefined
    if (url.href === `${customRoot}/cli/me` && headers?.['x-api-key'] === explicitKey)
      return Response.json({ user: { publicId: 'u_studio', email: 'owner@studio-example.com' }, sites: [] })
    throw new Error(`Unexpected request: ${url.href}`)
  })

  await run('login', { 'mode': 'hosted', 'api-root': customRoot, 'api-key': explicitKey, 'quiet': true })
  expect(await runWithCliRuntime(runtime, resolveAuthentication)).toEqual({ _tag: 'Hosted', apiRoot: customRoot, apiKey: explicitKey })
})
