import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { defineResponseObject } from '../http-core'
import { integerQuery, pagination } from '../operation-parts'

const bingIndexingEvidenceQuery = z.strictObject({
  limit: integerQuery(z.number().int().min(1).max(500), /^(?:[1-9]|[1-9]\d|[1-4]\d{2}|500)$/).optional(),
  offset: integerQuery(z.number().int().min(0), /^(?:0|[1-9]\d*)$/).optional(),
})

const observedBingIndexingEvidence = defineResponseObject({
  _tag: z.literal('observed'),
  searchEngine: z.literal('bing'),
  url: z.url(),
  observedAt: z.iso.datetime(),
  providerEvidenceAt: z.iso.datetime(),
  freshness: z.enum(['current', 'stale']),
  discoveryTime: z.iso.datetime().nullable(),
  lastCrawlTime: z.iso.datetime().nullable(),
  originHttpStatus: z.number().int().min(100).max(599).nullable(),
  documentSize: z.number().int().nonnegative(),
  anchorCount: z.number().int().nonnegative(),
  totalChildUrlCount: z.number().int().nonnegative(),
  uncertaintyReason: z.literal('indexed-verdict-unavailable'),
})

const unknownBingIndexingEvidence = defineResponseObject({
  _tag: z.literal('unknown'),
  searchEngine: z.literal('bing'),
  url: z.url(),
  observedAt: z.iso.datetime(),
  reason: z.enum(['not-discovered', 'not-observed']),
})

const unavailableBingIndexingEvidence = defineResponseObject({
  _tag: z.literal('unavailable'),
  searchEngine: z.literal('bing'),
  url: z.url(),
  observedAt: z.iso.datetime(),
  reason: z.enum([
    'authentication-required',
    'permission-denied',
    'site-unverified',
    'throttled',
    'quota-unavailable',
    'provider-error',
  ]),
  retryAt: z.iso.datetime().nullable(),
})

export const listSiteBingIndexingEvidence = defineSiteRead({
  id: 'partner.sites.indexing.bing.evidence.list',
  path: '/sites/{siteId}/indexing/bing/evidence',
  scope: 'indexing:read',
  introduced: '1.5.0',
  query: bingIndexingEvidenceQuery,
  response: defineResponseObject({
    searchEngine: z.literal('bing'),
    siteUrl: z.url(),
    indexingEvidence: z.array(z.discriminatedUnion('_tag', [
      observedBingIndexingEvidence.producer,
      unknownBingIndexingEvidence.producer,
      unavailableBingIndexingEvidence.producer,
    ])),
    pagination: pagination.producer,
  }, {
    searchEngine: z.literal('bing'),
    siteUrl: z.url(),
    indexingEvidence: z.array(z.discriminatedUnion('_tag', [
      observedBingIndexingEvidence.client,
      unknownBingIndexingEvidence.client,
      unavailableBingIndexingEvidence.client,
    ])),
    pagination: pagination.client,
  }),
  reads: 'site.indexing',
  docs: {
    summary: 'List Bing Indexing Evidence',
    description: 'Returns dated Bing discovery and crawl observations. It does not return an indexed verdict.',
    tags: ['Indexing'],
    example: {
      query: { limit: 100, offset: 0 },
      data: {
        searchEngine: 'bing',
        siteUrl: 'https://example.com/',
        indexingEvidence: [],
        pagination: { total: 0, limit: 100, offset: 0, hasMore: false },
      },
    },
  },
})
