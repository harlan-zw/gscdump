import type { GrantEnded } from '../../src'
import { describe, expectTypeOf, it } from 'vitest'
import { GscApiError, refreshAccessTokenResult } from '../../src'

/** What a host does when a person must sign in again. */
declare function countAgainstPerson(ended: GrantEnded): void

describe('refreshAccessTokenResult', () => {
  it('lets only an ended grant count against the person', async () => {
    const result = await refreshAccessTokenResult('refresh', 'client', 'secret')
    if (result.ok)
      return
    // @ts-expect-error a wrong client secret is not the fault of the person
    countAgainstPerson(result.error)
    if (result.error.kind === 'client-refused')
      expectTypeOf(result.error.reason).toEqualTypeOf<string | null>()
    if (result.error.kind === 'grant-ended')
      countAgainstPerson(result.error)
  })

  it('refuses an ended grant that Google did not report', () => {
    const cause = new GscApiError('Bad Request', { code: 400, message: 'Bad Request' })
    // @ts-expect-error only a token request creates one
    countAgainstPerson({ kind: 'grant-ended', message: cause.message, cause })
  })
})
