import { describe, expect, it } from 'vitest'
import {
  OPEN_ITEMS_MAX,
  OPEN_LISTS,
  OPEN_TARGETS_MAX,
  openTargetsRequestSchema,
  parseOpenTarget,
  siteHost,
} from '../src/open'

describe('open target contracts', () => {
  it('normalizes hosts consistently while preserving www.', () => {
    expect(siteHost('WWW.Example.COM.')).toBe('www.example.com')
    expect(siteHost('Example.COM.')).toBe('example.com')
    expect(siteHost('www.example.com')).not.toBe(siteHost('example.com'))
    expect(siteHost('  docs.example.com  ')).toBe('docs.example.com')
  })

  it('parses sites, bare hosts, sc-domain properties, and site IDs', () => {
    expect(parseOpenTarget('sites')).toEqual({ _tag: 'Ok', value: { _tag: 'Sites' } })
    expect(parseOpenTarget('www.Example.com')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'Site', site: 'www.example.com', host: 'www.example.com' },
    })
    expect(parseOpenTarget('sc-domain:example.com')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'Site', site: 'sc-domain:example.com', host: 'example.com' },
    })
    expect(parseOpenTarget('s_01abcXYZ')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'Site', site: 's_01abcXYZ', host: null },
    })
    expect(parseOpenTarget('sc-creator-profile_ab12')).toMatchObject({ _tag: 'Ok', value: { _tag: 'Site', site: 'sc-creator-profile_ab12' } })
    expect(parseOpenTarget('d_example.com')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'Site', site: 'd_example.com', host: null },
    })
    expect(parseOpenTarget('h_example.com')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'Site', site: 'h_example.com', host: null },
    })
    expect(parseOpenTarget('d_example.com:pages')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'List', site: 'd_example.com', host: null, list: 'pages', filters: {} },
    })
    expect(parseOpenTarget('h_example.com_docs:clicks')).toEqual({
      _tag: 'Ok',
      value: { _tag: 'List', site: 'h_example.com_docs', host: null, list: 'clicks', filters: {} },
    })
  })

  it('parses every supported list and key=value filters', () => {
    for (const list of OPEN_LISTS) {
      expect(parseOpenTarget(`example.com:${list}`)).toEqual({
        _tag: 'Ok',
        value: { _tag: 'List', site: 'example.com', host: 'example.com', list, filters: {} },
      })
    }

    expect(parseOpenTarget('sc-domain:example.com:queries,page=/pricing,limit=10,days=90')).toEqual({
      _tag: 'Ok',
      value: {
        _tag: 'List',
        site: 'sc-domain:example.com',
        host: 'example.com',
        list: 'queries',
        filters: { page: '/pricing', limit: '10', days: '90' },
      },
    })

    expect(parseOpenTarget('s_01:indexing,status=not_indexed,limit=25')).toEqual({
      _tag: 'Ok',
      value: {
        _tag: 'List',
        site: 's_01',
        host: null,
        list: 'indexing',
        filters: { status: 'not_indexed', limit: '25' },
      },
    })
  })

  it('parses full Page URLs and preserves commas in paths and www. hosts', () => {
    expect(parseOpenTarget('https://www.Example.com/docs/a,b?tab=1')).toEqual({
      _tag: 'Ok',
      value: {
        _tag: 'Page',
        site: 'www.example.com',
        host: 'www.example.com',
        url: 'https://www.example.com/docs/a,b?tab=1',
        path: '/docs/a,b?tab=1',
      },
    })
  })

  it('rejects empty, malformed, and unknown targets with clear errors', () => {
    expect(parseOpenTarget('')._tag).toBe('Err')
    expect(parseOpenTarget('not-a-host')._tag).toBe('Err')
    expect(parseOpenTarget('ftp://example.com/a')._tag).toBe('Err')
    expect(parseOpenTarget('https://[invalid')._tag).toBe('Err')
    expect(parseOpenTarget('example.com:')._tag).toBe('Err')

    const unknownList = parseOpenTarget('example.com:scores')
    expect(unknownList._tag).toBe('Err')
    if (unknownList._tag === 'Err')
      expect(unknownList.error).toContain('Unknown list')

    const badFilter = parseOpenTarget('example.com:pages,limit')
    expect(badFilter._tag).toBe('Err')
    if (badFilter._tag === 'Err')
      expect(badFilter.error).toContain('key=value')

    const emptyFilterVal = parseOpenTarget('example.com:pages,limit=')
    expect(emptyFilterVal._tag).toBe('Err')
  })

  it('enforces 1..20 targets cap and date window rules in openTargetsRequestSchema', () => {
    const twenty = Array.from({ length: OPEN_TARGETS_MAX }, (_, i) => `site${i}.example.com`)
    expect(openTargetsRequestSchema.safeParse({ targets: twenty }).success).toBe(true)

    const twentyOne = [...twenty, 'extra.example.com']
    const tooMany = openTargetsRequestSchema.safeParse({ targets: twentyOne })
    expect(tooMany.success).toBe(false)

    // With `at`, up to OPEN_ITEMS_MAX items are accepted.
    const fiftyPaths = Array.from({ length: 50 }, (_, i) => `/p/${i}`)
    expect(openTargetsRequestSchema.safeParse({ targets: fiftyPaths, at: 'example.com:indexing' }).success).toBe(true)
    const tooManyItems = Array.from({ length: OPEN_ITEMS_MAX + 1 }, (_, i) => `/p/${i}`)
    expect(openTargetsRequestSchema.safeParse({ targets: tooManyItems, at: 'example.com:indexing' }).success).toBe(false)

    // Date bounds validation
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], startDate: '2026-03-01' }).success).toBe(false)
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], startDate: '2026-03-28', endDate: '2026-03-01' }).success).toBe(false)
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], startDate: '2024-01-01', endDate: '2026-01-01' }).success).toBe(false)
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], startDate: '2025-01-01', endDate: '2026-04-30' }).success).toBe(true)
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], days: 0 }).success).toBe(false)
    expect(openTargetsRequestSchema.safeParse({ targets: ['sites'], days: 28 }).success).toBe(true)
  })
})
