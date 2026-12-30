import type { SiteHoldReason, UserAllowanceNoticeData, WebhookEnvelope } from '@gscdump/contracts'
import type { GscdumpV1OperationResponse } from '../src/v1/http'
import type { VerifiedWebhook } from '../src/webhook'
import { describe, expectTypeOf, it } from 'vitest'
import { parseWebhookPayload } from '../src/webhook'

describe('parseWebhookPayload', () => {
  const options = { secret: 'whsec_test' }

  it('narrows data by event', async () => {
    const payload = await parseWebhookPayload('{}', options)
    if (payload._tag === 'KnownEvent' && payload.envelope.event === 'user.allowance.notice')
      expectTypeOf(payload.envelope.data).toEqualTypeOf<UserAllowanceNoticeData>()
  })

  it('makes the receiver handle an event that it does not know', async () => {
    const payload = await parseWebhookPayload('{}', options)
    // @ts-expect-error the envelope is behind the tag
    void payload.event
    if (payload._tag === 'UnknownEvent')
      expectTypeOf(payload.envelope.event).toEqualTypeOf<string>()
  })

  it('stays assignable to the untyped envelope', async () => {
    const payload = await parseWebhookPayload('{}', options)
    if (payload._tag === 'KnownEvent')
      expectTypeOf(payload.envelope).toExtend<WebhookEnvelope>()
  })

  it('keeps the explicit data type argument', async () => {
    const payload = await parseWebhookPayload<{ transition: string }>('{}', options)
    if (payload._tag === 'KnownEvent')
      expectTypeOf(payload.envelope.data).toEqualTypeOf<{ transition: string }>()
  })

  it('requires a secret that is set', () => {
    const environment: Record<string, string | undefined> = {}
    // @ts-expect-error a variable that can be unset
    void parseWebhookPayload('{}', { secret: environment.WEBHOOK_SECRET })
    // @ts-expect-error no options
    void parseWebhookPayload('{}')
    // @ts-expect-error there is no way to skip the check
    void parseWebhookPayload('{}', { ...options, validateSignature: false })
  })

  it('returns a proof that no other envelope has', () => {
    expectTypeOf<WebhookEnvelope>().not.toExtend<VerifiedWebhook<WebhookEnvelope>>()
  })
})

describe('entitlement response types', () => {
  it('reads as a hold reason or null on each lifecycle Site', () => {
    type LifecycleSite = GscdumpV1OperationResponse<'partner.users.lifecycle.get'>['data']['sites'][number]
    expectTypeOf<LifecycleSite['hold']>().toEqualTypeOf<SiteHoldReason | null>()
  })

  it('carries Meters only on a metered response', () => {
    type Entitlements = GscdumpV1OperationResponse<'partner.users.entitlements.get'>['data']
    expectTypeOf<Extract<Entitlements, { mode: 'metered' }>['meters']['urlInspections']['allowance']>().toEqualTypeOf<number | null>()
    expectTypeOf<Extract<Entitlements, { mode: 'exempt' }>>().not.toHaveProperty('meters')
  })
})
