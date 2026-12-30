import {
  parseWebhookPayload,
  readWebhookHeaders,
  signWebhookPayload,
  verifyWebhookSignature,
  WEBHOOK_CONTRACT_VERSION,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '../src/webhook'

const SECRET = 'whsec_test'

function envelopeOf(event: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    contractVersion: WEBHOOK_CONTRACT_VERSION,
    deliveryId: 'whd_1',
    event,
    partnerId: 'partner_1',
    userId: null,
    siteId: 's_01',
    lifecycleRevision: 1,
    occurredAt: '2026-05-11T00:00:00.000Z',
    data: {},
    ...extra,
  }
}

describe('partner webhooks', () => {
  it.each([
    ['undefined', undefined],
    ['empty', ''],
    ['blank', '  '],
  ])('rejects a forged event when the secret is %s', async (_, secret) => {
    const forged = JSON.stringify(envelopeOf('site.analytics.ready'))

    await expect(parseWebhookPayload(forged, { secret: secret as string, signature: 'sha256=00' }))
      .rejects
      .toThrow('The webhook secret is empty')
    await expect(verifyWebhookSignature(forged, 'sha256=00', secret as string)).rejects.toThrow('The webhook secret is empty')
  })

  it('names the missing secret when JavaScript passes no options', async () => {
    const parse = parseWebhookPayload as (payload: string) => Promise<unknown>

    await expect(parse(JSON.stringify(envelopeOf('site.analytics.ready')))).rejects.toThrow('The webhook secret is empty')
  })

  it('rejects a payload without a signature', async () => {
    await expect(parseWebhookPayload(JSON.stringify(envelopeOf('site.analytics.ready')), { secret: SECRET }))
      .rejects
      .toThrow('Invalid webhook signature')
  })

  it('gives a signed event that this version does not know as a value', async () => {
    const payload = JSON.stringify(envelopeOf('site.future.happened', { data: { score: 4 } }))
    const signature = await signWebhookPayload(payload, SECRET)

    await expect(parseWebhookPayload(payload, { secret: SECRET, signature })).resolves.toMatchObject({
      _tag: 'UnknownEvent',
      envelope: { event: 'site.future.happened', deliveryId: 'whd_1', siteId: 's_01', data: { score: 4 } },
    })
  })

  it('rejects a signed unknown event without the base envelope', async () => {
    const payload = JSON.stringify({ event: 'site.future.happened' })
    const signature = await signWebhookPayload(payload, SECRET)

    await expect(parseWebhookPayload(payload, { secret: SECRET, signature })).rejects.toThrow()
  })

  it('signs and verifies raw JSON payloads', async () => {
    const secret = SECRET
    const payload = JSON.stringify({ deliveryId: 'whd_1', event: 'site.analytics.ready' })
    const signature = await signWebhookPayload(payload, secret)

    expect(signature).toMatch(/^sha256=[\da-f]{64}$/)
    await expect(verifyWebhookSignature(payload, signature, secret)).resolves.toBe(true)
    await expect(verifyWebhookSignature(`${payload} `, signature, secret)).resolves.toBe(false)
  })

  it('parses payloads with signature validation and header helpers', async () => {
    const secret = SECRET
    const envelope = {
      contractVersion: WEBHOOK_CONTRACT_VERSION,
      deliveryId: 'whd_1',
      event: 'site.indexing.ready',
      partnerId: 'partner_1',
      userId: null,
      externalUserId: null,
      externalSiteId: null,
      lifecycleRevision: 456,
      occurredAt: '2026-05-11T00:00:00.000Z',
      data: {},
    } as const
    const payload = JSON.stringify(envelope)
    const signature = await signWebhookPayload(payload, secret)
    const headers = new Headers({
      [WEBHOOK_EVENT_HEADER]: envelope.event,
      [WEBHOOK_DELIVERY_HEADER]: envelope.deliveryId,
      [WEBHOOK_SIGNATURE_HEADER]: signature,
      [WEBHOOK_TIMESTAMP_HEADER]: envelope.occurredAt,
    })

    expect(readWebhookHeaders(headers)).toMatchObject({
      event: envelope.event,
      delivery: envelope.deliveryId,
      timestamp: envelope.occurredAt,
      signature,
    })
    await expect(parseWebhookPayload(payload, { secret, headers })).resolves.toEqual({ _tag: 'KnownEvent', envelope })
    await expect(parseWebhookPayload(payload, { secret, signature: 'sha256=bad' })).rejects.toThrow('Invalid webhook signature')
  })
})
