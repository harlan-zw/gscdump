import type { AnswerDataState } from '../src'
import { describe, expect, it } from 'vitest'
import { answerDataStateV1Schemas } from '../src'
import { createGscdumpV1Protocol } from '../src/v1'

// `meta.dataState` says why the numbers of an answer are old, partial or not
// measured. Every answer about one Site has a place for it.

const lost: AnswerDataState = {
  id: 'searchConsole',
  view: 'ready',
  reason: 'reauth_required',
  notices: ['broken', 'stale'],
  covers: { from: '2025-08-25', to: '2026-12-04' },
  lastRowDate: '2026-12-03',
  message: 'Google access expired for this Site. No new data arrives, and the saved data stays readable.',
  fix: { who: 'site_owner', action: 'Reconnect Google.', url: 'https://gscdump.com/app/integrations' },
}

const { analytics, partner } = createGscdumpV1Protocol().surfaces
const answers = [...Object.values(partner.operations), ...Object.values(analytics.operations)]
  .filter(operation => operation.semantics.kind === 'query' && operation.path.startsWith('/sites/') && !('mediaType' in operation.responses[200] && operation.responses[200].mediaType))
  .map(operation => [operation.id, operation.responses[200], operation.docs.examples.response] as const)

describe('the state of an answer', () => {
  it.each(answers)('has a place in %s', (_id, { producer, client }, example) => {
    const { data, meta } = client.parse(example) as { data: unknown, meta: object }
    const answer = { data, meta: { ...meta, dataState: lost } }
    expect((client.parse(answer) as typeof answer).meta.dataState).toEqual(lost)
    const issues = producer.safeParse(answer).error?.issues ?? []
    expect(issues.filter(issue => issue.path[0] === 'meta')).toEqual([])
  })

  it('needs the data set, the view and one sentence, and nothing more', () => {
    const { producer } = answerDataStateV1Schemas
    expect(producer.safeParse({ id: 'indexing', view: 'pending', message: 'The first URL Inspections are running.' }).success).toBe(true)
    for (const key of ['id', 'view', 'message'])
      expect(producer.safeParse({ ...lost, [key]: undefined }).success, key).toBe(false)
    for (const wrong of [{ id: 'search-console' }, { view: 'healthy' }, { notices: ['old'] }, { url: 'https://example.com' }, { fix: { who: 'owner@example.com', action: 'Reconnect Google.' } }])
      expect(producer.safeParse({ ...lost, ...wrong }).success, JSON.stringify(wrong)).toBe(false)
  })

  it('never fails the answer when a newer host says something else', () => {
    const newer = { ...lost, id: 'newDataSet', view: 'archived', notices: ['moved'], fix: { who: 'anyone', action: 'Wait.', command: 'gscdump sync' }, since: '2026-12-01' }
    expect(answerDataStateV1Schemas.client.parse(newer)).toEqual(newer)
  })
})
