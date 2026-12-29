// The Store holds every search type. These commands report web search, so an
// image day must not add to their numbers.

import type { LocalStore } from '../../src/local-store'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLocalStore } from '../../src/local-store'

const mockContext = vi.hoisted(() => ({ createCommandContext: vi.fn() }))
vi.mock('../../src/context', () => ({ createCommandContext: mockContext.createCommandContext }))

const { analyzeCommand } = await import('../../src/commands/analyze')
const { entitiesCommand } = await import('../../src/commands/entities')
const { rollupsCommand } = await import('../../src/commands/rollups')

const SITE = 'https://example.com/'
const DAY = '2026-04-10'

let dir: string
let store: LocalStore
let printed: string[]

function row(column: 'query' | 'url', value: string, clicks: number, impressions: number): Record<string, unknown> {
  return { [column]: value, date: DAY, clicks, impressions, sum_position: impressions }
}

async function run(command: unknown, args: Record<string, unknown>): Promise<any> {
  await (command as { run: (ctx: { args: Record<string, unknown> }) => Promise<void> }).run({ args: { json: true, site: SITE, ...args } })
  return JSON.parse(printed.at(-1)!)
}

function sub(command: { subCommands?: unknown }, name: string): any {
  return (command.subCommands as Record<string, unknown>)[name]
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gscdump-search-type-'))
  store = createLocalStore({ dataDir: dir })
  printed = []
  vi.spyOn(console, 'log').mockImplementation(line => void printed.push(String(line)))
  mockContext.createCommandContext.mockResolvedValue({ store, resolveSite: async () => SITE })
  const tenant = { userId: store.userId, siteId: store.siteIdFor(SITE), date: DAY }
  await store.engine.writeDay({ ...tenant, table: 'queries' }, [row('query', 'nuxt seo', 10, 100), row('query', 'vue search ranking', 5, 50)])
  await store.engine.writeDay({ ...tenant, table: 'queries', searchType: 'image' }, [row('query', 'nuxt seo', 90, 900), row('query', 'nuxt logo', 40, 400)])
  await store.engine.writeDay({ ...tenant, table: 'pages' }, [row('url', '/a', 7, 70)])
  await store.engine.writeDay({ ...tenant, table: 'pages', searchType: 'image' }, [row('url', '/a', 700, 7000)])
})

afterEach(async () => {
  vi.restoreAllMocks()
  mockContext.createCommandContext.mockReset()
  await rm(dir, { recursive: true, force: true })
})

describe('commands that report web search', () => {
  it('embeds and clusters web queries only', async () => {
    const embedded: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { input } = JSON.parse(String(init?.body)) as { input: string[] }
      embedded.push(...input)
      return new Response(JSON.stringify({ embeddings: input.map(() => [1, 0]) }), { status: 200 })
    })
    await run(sub(sub(entitiesCommand, 'embeddings'), 'build'), { 'provider': 'ollama', 'model': 'm', 'min-impressions': '10' })
    expect(embedded.toSorted()).toEqual(['nuxt seo', 'vue search ranking'])

    const output = await run(sub(analyzeCommand, 'semantic-clusters'), { 'start': DAY, 'end': DAY, 'min-impressions': '10', 'threshold': '0.9' })
    expect(output.results).toEqual([expect.objectContaining({ keywordCount: 2, totalClicks: 15, totalImpressions: 150 })])
  })

  it('rebuilds rollups from web rows only', async () => {
    const { sites } = await run(sub(rollupsCommand, 'rebuild'), {})
    const daily = sites[0].rollups.find((rollup: { id: string }) => rollup.id === 'daily_totals')
    const envelope = JSON.parse(new TextDecoder().decode(await store.dataSource.read(daily.objectKey)))
    expect(envelope.payload).toEqual([expect.objectContaining({ clicks: 7, impressions: 70 })])
  })
})
