import type { $Fetch } from 'ofetch'
import { resolveSiteInput } from 'gscdump'
import { googleSearchConsole } from 'gscdump/client'
import { fetchSitesWithSitemaps } from 'gscdump/sites'
import { describe, expect, it, vi } from 'vitest'

const siteUrl = 'sc-creator-profile:youtube.com/channel/UCExample'
const property = { siteUrl, permissionLevel: 'siteOwner', platformProperty: { platform: 'youtube' } }

describe('platform properties', () => {
  it('resolves the exact case-sensitive identifier returned by Google', () => {
    expect(resolveSiteInput(siteUrl, [property])).toMatchObject({ kind: 'resolved', siteUrl })
    expect(resolveSiteInput(siteUrl.toLowerCase(), [property])).toMatchObject({ kind: 'not-found' })
    expect(resolveSiteInput('youtube.com/channel/UCExample', [property])).toMatchObject({ kind: 'not-found' })
  })

  it('keeps platform properties out of sitemap fan-out', async () => {
    const website = { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }
    const fetch = vi.fn().mockResolvedValueOnce({ siteEntry: [property, website] }).mockResolvedValueOnce({})
    const client = googleSearchConsole('token', { fetch: fetch as unknown as $Fetch })

    await expect(fetchSitesWithSitemaps(client)).resolves.toEqual([{ ...website, sitemaps: [] }])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1]?.[0]).toContain('/sites/sc-domain:example.com/sitemaps')
  })

  it('rejects deletion before calling Google', async () => {
    const fetch = vi.fn()
    const client = googleSearchConsole('token', { fetch: fetch as unknown as $Fetch })

    await expect(client.sites.delete(siteUrl)).rejects.toThrow(/Platform properties/)
    expect(fetch).not.toHaveBeenCalled()
  })
})
