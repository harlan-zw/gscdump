import type { HttpV1OperationDefinition } from '@gscdump/contracts/v1/http'
import { defineHttpOperation } from '@gscdump/contracts/v1/http'
import { describe, it } from 'vitest'
import { z } from 'zod'

declare const base: Omit<HttpV1OperationDefinition, 'spends' | 'repeat' | 'semantics' | 'request'>
declare const params: { params: null, query: null, headers: null }
const query = { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' } as const
const safe = { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null } as const
const once = { ...safe, idempotent: false, retry: 'never' } as const
const keyed = { ...params, body: z.object({ url: z.string(), idempotencyKey: z.string() }) }
const plain = { ...params, body: z.object({ url: z.string() }) }

describe('what an operation spends', () => {
  it('must be said, with how a repeat is recognised', () => {
    // @ts-expect-error every operation says what it spends
    defineHttpOperation({ ...base, request: plain, semantics: query })
    defineHttpOperation({ ...base, request: plain, semantics: query, spends: null })

    // @ts-expect-error a spend says how the host recognises a repeat
    defineHttpOperation({ ...base, request: keyed, semantics: safe, spends: 'indexnow-urls' })
    // @ts-expect-error the body has no key
    defineHttpOperation({ ...base, request: plain, semantics: safe, spends: 'indexnow-urls', repeat: 'idempotency-key' })
    defineHttpOperation({ ...base, request: keyed, semantics: safe, spends: 'indexnow-urls', repeat: 'idempotency-key' })
    defineHttpOperation({ ...base, request: plain, semantics: safe, spends: 'sites', repeat: 'same-state' })
    defineHttpOperation({ ...base, request: plain, semantics: once, spends: 'url-inspections' })
  })
})
