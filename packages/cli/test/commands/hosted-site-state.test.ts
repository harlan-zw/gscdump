import type { SiteDataState } from '@gscdump/contracts'
import type { CliRuntime } from '../../src/runtime'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { createCliRuntime } from '../../src/runtime'

// A Site without search traffic, a Site whose Google access ended, and a
// healthy one all had `syncStatus: synced` or `error`. gscdump.com now sends
// what it knows, so the CLI says why there are no rows and who can change it.

const linked = { _tag: 'linked' } as const
const idle = { _tag: 'idle' } as const
const covers = { from: '2026-09-13', to: '2026-12-20' }
const held = { _tag: 'held', covers, lastRowAt: '2026-12-19', freshUntil: '2099-01-01T00:00:00.000Z', complete: true } as const

const EMPTY: SiteDataState = { access: linked, data: { _tag: 'empty', askedAt: null, freshUntil: null, complete: true }, work: idle }
const HEALTHY: SiteDataState = { access: linked, data: held, work: idle }
const EXPIRED: SiteDataState = { access: { _tag: 'broken', fault: 'reauth_required' }, data: held, work: idle }
const EXPIRED_WITHOUT_DAYS: SiteDataState = { access: { _tag: 'broken', fault: 'reauth_required' }, data: { _tag: 'none' }, work: idle }
const FAILED: SiteDataState = { access: linked, data: { _tag: 'none' }, work: { _tag: 'failed', cause: 'ours' } }
const backfilling = (): SiteDataState => ({ access: linked, data: { ...held, complete: false }, work: { _tag: 'moving', step: 'running', since: new Date().toISOString(), waitMs: 86_400_000 } })

describe('the state of a hosted Site', () => {
  let runtime: CliRuntime
  let stdout: string[]
  let stderr: string
  let site: Record<string, unknown>
  let issuer: Record<string, unknown>
  let refusal: Record<string, unknown> | null
  let rows: Record<string, unknown>[]
  let answerState: Record<string, unknown> | null

  beforeEach(async () => {
    const configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-hosted-state-'))
    await fs.writeFile(path.join(configDir, 'config.json'), JSON.stringify({ dataDir: path.join(configDir, 'data') }))
    stdout = []
    stderr = ''
    refusal = null
    rows = []
    answerState = null
    issuer = { _tag: 'gscdump' }
    site = { siteId: 's_site', siteUrl: 'example.com', syncStatus: 'synced', oldestDateSynced: covers.from, newestDateSynced: covers.to }
    runtime = createCliRuntime({
      configDir,
      environment: { GSCDUMP_API_KEY: 'gsd_user_private', GSCDUMP_CONFIG_DIR: configDir },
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
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname === '/api/cli/me')
        return Response.json({ user: { publicId: 'u_me', email: 'user@example.com' }, issuer, sites: [site] })
      if (url.pathname === '/api/analytics/v1/sites/s_site/rows') {
        const message = refusal?.reason === 'range_not_synced'
          ? `The record for this Site does not hold ${refusal.missingStart} to ${refusal.missingEnd}.`
          : 'This Site has no synced data yet. Try again when Sync finishes.'
        return refusal
          ? Response.json({ error: { code: 'invalid_request', message, requestId: 'req_1', retryable: false, details: refusal } }, { status: 409 })
          : Response.json({ data: { rows }, meta: { requestId: 'req_1', surface: 'analytics', version: '1.0', sourceName: 'record', sourceKind: 'row', queryMs: 1, ...(answerState ? { dataState: answerState } : {}) } })
      }
      throw new Error(`Unexpected request: ${url.pathname}`)
    }))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await fs.rm(runtime.configDir, { recursive: true, force: true })
  })

  const run = (...rawArgs: string[]) => runCli({ rawArgs, runtime, loadEnv: false })
  const output = () => stdout.join('\n')
  const query = (...extra: string[]) => run('query', '--site', 'example.com', '-d', 'date', '--start', '2026-12-01', '--end', '2026-12-14', ...extra)
  const send = (searchConsole: unknown) => {
    site.dataStates = { searchConsole }
  }

  describe('gscdump query with rows', () => {
    const state = { id: 'searchConsole', view: 'ready', reason: 'reauth_required', message: 'Google access expired for this Site.' }

    beforeEach(() => {
      rows = [{ date: '2026-12-01', clicks: 3, impressions: 40, ctr: 0.075, position: 4 }]
      send(EXPIRED)
    })

    it('says that the rows are old, and who must act', async () => {
      answerState = state
      await query('--format', 'json')
      expect(JSON.parse(output())).toMatchObject({ total: 1, meta: { source: 'hosted', dataState: state } })
      expect(JSON.parse(output()).meta).not.toHaveProperty('noRows')
      expect(stderr).toContain('Google access expired for this Site.')
      expect(stderr).toContain('The Site owner must reconnect Google at https://gscdump.com/')
    })

    it('uses the words of the answer when the account says nothing about the Site', async () => {
      delete site.dataStates
      answerState = state
      await query('--format', 'json')
      expect(stderr).toContain('Google access expired for this Site.')
    })

    it('adds nothing when gscdump.com sends no state', async () => {
      await query('--format', 'json')
      expect(JSON.parse(output()).meta).toEqual({ source: 'hosted' })
      expect(stderr).not.toContain('Google access')
    })
  })

  describe('gscdump sites', () => {
    it('says that Google has nothing for a Site that otherwise reads as healthy', async () => {
      send(EMPTY)
      await expect(run('sites')).resolves.toBe(0)
      expect(output()).toContain('synced: 2026-09-13 to 2026-12-20')
      expect(output()).toContain('Search Console reports no rows for this Site.')

      stdout = []
      await run('sites', '--json')
      expect(JSON.parse(output())[0].hostedSync.searchConsole).toEqual({
        view: 'no_data',
        message: 'Backfill is complete, and Search Console reports no rows for this Site.',
      })
    })

    it('says who must act after Google access ended, and where', async () => {
      send(EXPIRED)
      await run('sites')
      expect(output()).toContain('Google access expired for this Site. No new data arrives, and the saved data stays readable. The Site owner must reconnect Google at https://gscdump.com/')

      stdout = []
      issuer = { _tag: 'partner', name: 'Example App' }
      await run('auth', 'status', '--json')
      expect(JSON.parse(output()).hostedSync[0].searchConsole).toEqual({
        view: 'ready',
        reason: 'reauth_required',
        notices: ['broken'],
        lastRowDate: '2026-12-19',
        message: 'Google access expired for this Site. No new data arrives, and the saved data stays readable.',
        nextStep: 'The Site owner must reconnect Google in Example App.',
      })
    })

    it('adds nothing to a healthy Site', async () => {
      send(HEALTHY)
      await run('sites')
      expect(output().split('\n').filter(line => line.includes('example.com') || line.trim().startsWith('Google'))).toHaveLength(1)
    })

    it.each<[string, unknown]>([
      ['an older gscdump.com without the field', undefined],
      ['a field that this version cannot read', { searchConsole: 'later' }],
      ['a state from a newer gscdump.com', { searchConsole: { access: { _tag: 'shared' }, data: { _tag: 'none' }, work: idle } }],
    ])('keeps the sync status for %s', async (_case, dataStates) => {
      if (dataStates)
        site.dataStates = dataStates
      await expect(run('sites', '--json')).resolves.toBe(0)
      const [listed] = JSON.parse(output())
      expect(listed.hostedSync).toMatchObject({ syncStatus: 'synced', newestDateSynced: covers.to })
      expect(listed.hostedSync.searchConsole?.message).toBeUndefined()
    })
  })

  describe('gscdump query without rows', () => {
    it('says that Google has nothing for the Site, and still exits 0 with the rows on stdout', async () => {
      send(EMPTY)
      await expect(query()).resolves.toBe(0)
      expect(JSON.parse(output())).toMatchObject({
        total: 0,
        data: [],
        meta: { source: 'hosted', noRows: { why: 'none_in_period', message: 'Backfill is complete, and Search Console reports no rows for this Site.' } },
      })
      expect(stderr).toContain('Search Console reports no rows for this Site.')
    })

    it.each<[string, SiteDataState, string[], string]>([
      ['a period that holds no row', HEALTHY, [], 'none_in_period'],
      ['a filter that matches nothing', HEALTHY, ['--query', 'nothing'], 'none_match'],
      ['days that Backfill has not reached', { ...backfilling(), data: { ...held, complete: false, covers: { from: '2026-12-10', to: '2026-12-20' } } }, [], 'not_covered'],
    ])('names %s', async (_case, state, extra, why) => {
      send(state)
      await expect(query(...extra)).resolves.toBe(0)
      expect(JSON.parse(output()).meta.noRows.why).toBe(why)
    })

    it('adds nothing when there are rows, or when the state is not known', async () => {
      expect(await query()).toBe(0)
      expect(JSON.parse(output()).meta).toEqual({ source: 'hosted' })
      stdout = []
      rows = [{ date: '2026-12-02', clicks: 1 }]
      send(HEALTHY)
      expect(await query()).toBe(0)
      expect(JSON.parse(output()).meta).toEqual({ source: 'hosted' })
    })
  })

  describe('a refused query', () => {
    const message = async (state: SiteDataState | null, details: Record<string, unknown>) => {
      stdout = []
      refusal = details
      if (state)
        send(state)
      await expect(query()).resolves.toBe(1)
      return JSON.parse(output()).error
    }

    it('never asks to try again in a few minutes when a person must act', async () => {
      const ended = await message(EXPIRED_WITHOUT_DAYS, { reason: 'record_not_ready', syncStatus: 'error' })
      expect(ended).toMatchObject({ code: 'RECORD_NOT_READY', nextCommand: null })
      expect(ended.message).toBe('The Site\'s record is not readable yet. Google access expired for this Site. The Site owner must reconnect Google at https://gscdump.com/auth/google?reauth=1&redirect=%2Fapp%2Fonboarding%3Fstep%3Dconnect-sites%26agent%3Dskip.')

      const failed = await message(FAILED, { reason: 'record_not_ready', syncStatus: 'error' })
      expect(failed.message).toContain('The first Sync stopped. No synced day is readable.')
      expect(failed.message).not.toContain('few minutes')
    })

    // The Sync status stays `syncing` when the grant ends during the first Sync.
    it.each<[string, SiteDataState, Record<string, unknown>]>([
      ['without a synced day', EXPIRED_WITHOUT_DAYS, {}],
      ['with synced days', EXPIRED, { oldestDateSynced: covers.from, newestDateSynced: covers.to }],
    ])('names ended access before a running Sync, %s', async (_case, state, days) => {
      const refused = await message(state, { reason: 'range_not_synced', missingStart: '2026-12-21', missingEnd: '2026-12-23', syncStatus: 'syncing', ...days })
      expect(refused.code).toBe('RANGE_NOT_SYNCED')
      expect(refused.message).toContain('The Site\'s record does not hold 2026-12-21 to 2026-12-23.')
      expect(refused.message).toContain('Google access expired for this Site.')
      expect(refused.message).toContain('The Site owner must reconnect Google at https://gscdump.com/')
      expect(refused.message).not.toContain('Sync is still running')
      expect(refused.message).not.toContain('gscdump sites')
    })

    it('does not promise a later day while syncing is paused', async () => {
      const paused: SiteDataState = { access: linked, data: held, work: { _tag: 'paused', by: 'billing' } }
      const refused = await message(paused, { reason: 'range_not_synced', missingStart: '2026-12-21', missingEnd: '2026-12-23', syncStatus: 'synced', oldestDateSynced: covers.from, newestDateSynced: covers.to })
      expect(refused.message).toContain('Syncing is paused. The synced days stay readable. Pick dates in that range with --start and --end.')
      expect(refused.message).not.toContain('later')
    })

    it('says that earlier days are on their way while Backfill runs, although Sync reads synced', async () => {
      const missing = { reason: 'range_not_synced', missingStart: '2026-09-01', missingEnd: '2026-09-05', syncStatus: 'synced', oldestDateSynced: covers.from, newestDateSynced: covers.to }
      expect((await message(backfilling(), missing)).message).toContain('Backfill is still adding earlier days. Try again later, or pick dates in that range with --start and --end.')
      expect((await message(HEALTHY, missing)).message).toContain('Pick dates in that range with --start and --end.')
      expect((await message(HEALTHY, missing)).message).not.toContain('Backfill')
    })
  })
})
