import { z } from 'zod'
import { gscdumpIndexingTransitionFieldSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { defineResponseObject } from '../http-core'
import { calendarDate, integerQuery } from '../operation-parts'

const indexingTransitionsQuery = z.strictObject({
  startDate: calendarDate.optional(),
  endDate: calendarDate.optional(),
  field: gscdumpIndexingTransitionFieldSchema.optional(),
  fromValue: z.string().min(1).max(2048).optional(),
  toValue: z.string().min(1).max(2048).optional(),
  limit: integerQuery(z.number().int().min(1).max(500), /^(?:[1-9]|[1-9]\d|[1-4]\d{2}|500)$/).optional(),
  offset: integerQuery(z.number().int().min(0), /^(?:0|[1-9]\d*)$/).optional(),
}).superRefine((value, ctx) => {
  if ((value.startDate === undefined) !== (value.endDate === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: [value.startDate === undefined ? 'startDate' : 'endDate'],
      message: 'startDate and endDate must be supplied together',
    })
  }
  if (value.startDate && value.endDate && value.startDate > value.endDate)
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'endDate must not precede startDate' })
})

const indexingTransition = defineResponseObject({
  url: z.string(),
  field: gscdumpIndexingTransitionFieldSchema,
  fromValue: z.string().nullable(),
  toValue: z.string().nullable(),
  changedAfter: z.string(),
  changedBefore: z.string(),
  detectedAt: z.string(),
  observationGapDays: z.number().nonnegative(),
})

const emptyObservationWindow = defineResponseObject({
  _tag: z.literal('empty'),
  gapDaysMedian: z.null(),
  gapDaysP90: z.null(),
  sampleSize: z.literal(0),
})

const sampledObservationWindow = defineResponseObject({
  _tag: z.literal('sampled'),
  gapDaysMedian: z.number().nonnegative(),
  gapDaysP90: z.number().nonnegative(),
  sampleSize: z.number().int().positive(),
})

const indexingTransitionsPagination = defineResponseObject({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})

const indexingTransitionsMeta = defineResponseObject({
  siteUrl: z.string(),
  startDate: calendarDate,
  endDate: calendarDate,
})

export const listSiteIndexingTransitions = defineSiteRead({
  id: 'partner.sites.indexing.transitions.list',
  path: '/sites/{siteId}/indexing/transitions',
  scope: 'indexing:read',
  introduced: '1.4.8',
  query: indexingTransitionsQuery,
  response: defineResponseObject({
    transitions: z.array(indexingTransition.producer),
    observationWindow: z.discriminatedUnion('_tag', [
      emptyObservationWindow.producer,
      sampledObservationWindow.producer,
    ]),
    pagination: indexingTransitionsPagination.producer,
    meta: indexingTransitionsMeta.producer,
  }, {
    transitions: z.array(indexingTransition.client),
    observationWindow: z.discriminatedUnion('_tag', [
      emptyObservationWindow.client,
      sampledObservationWindow.client,
    ]),
    pagination: indexingTransitionsPagination.client,
    meta: indexingTransitionsMeta.client,
  }),
  reads: 'site.indexing',
  docs: {
    summary: 'List observed indexing transitions',
    description: 'Returns URL inspection state changes as bounded observation intervals. detectedAt is the first observation showing the new state, not the exact change time.',
    tags: ['Indexing'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-07-26', field: 'coverageState' },
      data: {
        transitions: [],
        observationWindow: {
          _tag: 'empty',
          gapDaysMedian: null,
          gapDaysP90: null,
          sampleSize: 0,
        },
        pagination: { total: 0, limit: 100, offset: 0, hasMore: false },
        meta: {
          siteUrl: 'sc-domain:example.com',
          startDate: '2026-06-01',
          endDate: '2026-07-26',
        },
      },
    },
  },
})
