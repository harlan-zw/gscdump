import { gscdumpIndexingDiagnosticsResponseSchema, indexingDiagnosticsSchema } from '@gscdump/contracts'
import { createGscdumpV1Protocol } from '@gscdump/contracts/v1'
import { describe, expect, it } from 'vitest'

const meta = { requestId: 'req_stages', surface: 'partner', version: '1.0' } as const
const { getSiteIndexingDiagnostics } = createGscdumpV1Protocol().surfaces.partner.operations
const response200 = getSiteIndexingDiagnostics.responses[200]

function diagnosticsData(overrides: Record<string, unknown> = {}) {
  return {
    summary: { totalUrls: 100, indexed: 40, indexedPercent: 40 },
    issues: [],
    meta: { siteUrl: 'sc-domain:example.com' },
    ...overrides,
  }
}

describe('indexing diagnostics stages v1', () => {
  it.each([
    ['counts', { inspected: 100, crawled: 80, indexable: 60, indexed: 40 }],
    ['zeros', { inspected: 0, crawled: 0, indexable: 0, indexed: 0 }],
  ])('accepts valid Inspection stages (%s)', (_label, stages) => {
    const data = diagnosticsData({ stages })
    expect(response200.producer.parse({ data, meta }).data.stages).toEqual(stages)
    expect(response200.client.parse({ data, meta }).data.stages).toEqual(stages)
    expect(gscdumpIndexingDiagnosticsResponseSchema.parse(data).stages).toEqual(stages)
    expect(indexingDiagnosticsSchema.parse(data).stages).toEqual(stages)
  })

  it('allows diagnostics without stages for older hosts', () => {
    const data = diagnosticsData()
    expect(response200.producer.parse({ data, meta }).data.stages).toBeUndefined()
    expect(response200.client.parse({ data, meta }).data.stages).toBeUndefined()
    expect(gscdumpIndexingDiagnosticsResponseSchema.parse(data).stages).toBeUndefined()
    expect(indexingDiagnosticsSchema.parse(data).stages).toBeUndefined()
  })

  it.each([
    ['negative count', { inspected: -1, crawled: 0, indexable: 0, indexed: 0 }],
    ['float count', { inspected: 10, crawled: 5.5, indexable: 4, indexed: 2 }],
    ['missing field', { inspected: 10, crawled: 8, indexable: 6 }],
  ])('rejects invalid stages on producer and client (%s)', (_label, stages) => {
    const data = diagnosticsData({ stages })
    expect(response200.producer.safeParse({ data, meta }).success).toBe(false)
    expect(response200.client.safeParse({ data, meta }).success).toBe(false)
    expect(gscdumpIndexingDiagnosticsResponseSchema.safeParse(data).success).toBe(false)
    expect(indexingDiagnosticsSchema.safeParse(data).success).toBe(false)
  })

  it('rejects unknown stage keys on producer', () => {
    const stages = { inspected: 10, crawled: 8, indexable: 6, indexed: 4, discovered: 10 }
    expect(response200.producer.safeParse({ data: diagnosticsData({ stages }), meta }).success).toBe(false)
  })

  it('rejects unknown top-level data keys on producer while clients tolerate additive fields', () => {
    const stages = { inspected: 10, crawled: 8, indexable: 6, indexed: 4 }
    const withUnknownTopLevel = { data: diagnosticsData({ stages, cohorts: [] }), meta }
    expect(response200.producer.safeParse(withUnknownTopLevel).success).toBe(false)
    expect(response200.client.parse(withUnknownTopLevel).data).toMatchObject({ stages, cohorts: [] })

    const withAdditiveStage = { data: diagnosticsData({ stages: { ...stages, futureStage: 1 } }), meta }
    expect(response200.producer.safeParse(withAdditiveStage).success).toBe(false)
    expect(response200.client.parse(withAdditiveStage).data.stages).toMatchObject({ ...stages, futureStage: 1 })
  })
})
