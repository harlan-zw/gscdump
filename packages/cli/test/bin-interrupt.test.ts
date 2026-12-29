import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const binary = fileURLToPath(new URL('../bin/gscdump.mjs', import.meta.url))
const WARNING = 'The change can have happened. Check the result before you send it again.'

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'gscdump-interrupt-'))
  await writeFile(join(directory, 'silent-api.mjs'), `
globalThis.fetch = async (input) => {
  if (String(input).endsWith('/cli/me'))
    return Response.json({ user: { publicId: 'u_me', email: 'user@example.com' }, sites: [{ siteId: 's_site', siteUrl: 'sc-domain:example.com' }] })
  process.stderr.write('SENT\\n')
  setInterval(() => {}, 1000)
  return new Promise(() => {})
}
`)
})
afterEach(() => rm(directory, { recursive: true, force: true }))

/** Interrupt one call after its request left. */
function interrupt(args: string[], signal: NodeJS.Signals): Promise<{ code: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(directory, 'silent-api.mjs')).href, binary, '--config-dir', directory, ...args], {
      env: { PATH: process.env.PATH, HOME: directory, GSCDUMP_API_KEY: 'gsd_user_x', GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => stdout += chunk)
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      if (String(chunk).includes('SENT'))
        child.kill(signal)
    })
    child.once('error', reject)
    child.once('close', (code, ended) => resolve({ code, signal: ended, stdout, stderr: stderr.replace('SENT\n', '') }))
  })
}

// Windows has no signals. Ctrl-C there ends the process without a word, as before.
it.skipIf(process.platform === 'win32').each(['SIGINT', 'SIGTERM'] as const)('warns about a change that %s cuts off, and still ends by the signal', async (signal) => {
  const change = await interrupt(['api', 'partner.sites.annotations.delete', '--site', 'example.com', '--annotation-id', 'ann_1', '--yes'], signal)
  expect(change).toEqual({ code: null, signal, stdout: '', stderr: `${WARNING}\n` })
  const read = await interrupt(['api', 'partner.sites.annotations.list', '--site', 'example.com'], signal)
  expect(read).toEqual({ code: null, signal, stdout: '', stderr: '' })
}, 60_000)
