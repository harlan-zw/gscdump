import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { createCliRuntime } from '../../src/runtime'

// Scripts read the message of a JSON error, and a person reads the same text in
// a terminal. So it stays the text of gscdump.com, in a form that a terminal
// cannot obey.

let configDir: string
beforeEach(async () => {
  configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-json-errors-'))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await fs.rm(configDir, { recursive: true, force: true })
})

it.each([
  [['sql', 'SELECT 1', '--site', 'example.com']],
  [['fleet', '--json']],
  [['annotations', 'list', '--site', 'example.com', '--json']],
])('escapes what a terminal would obey in the JSON error of %j', async (argv) => {
  const message = 'Not "yours".\u001B[31m\u0007\n\u009B2K\u007F\u{202E}live'
  vi.stubGlobal('fetch', async (input: string | URL) => new URL(String(input)).pathname.endsWith('/cli/me')
    ? Response.json({ user: { publicId: 'u_me', email: 'user@example.com' }, sites: [{ siteId: 's_site', siteUrl: 'sc-domain:example.com' }] })
    : Response.json({ error: { code: 'forbidden', message, requestId: 'req_1', retryable: false, details: {} } }, { status: 403 }))
  let stdout = ''
  vi.spyOn(console, 'log').mockImplementation((...parts) => {
    stdout += parts.join(' ')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const exit = await runCli({ rawArgs: argv, runtime: createCliRuntime({ configDir, environment: { GSCDUMP_API_KEY: 'gsd_user_x', GSCDUMP_NO_SKILL_CHECK: '1', GSCDUMP_CONFIG_DIR: configDir } }) })
  expect(exit).toBe(1)
  expect(JSON.parse(stdout)).toEqual({ error: { code: 'FAILED', message, nextCommand: null } })
  // Only the line ends of the JSON itself are raw.
  expect(stdout).not.toMatch(/[^\P{C}\n]/u)
})
