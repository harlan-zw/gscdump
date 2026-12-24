import type { SiteDataSet, SiteDataStates, SiteDataStatesClient } from '@gscdump/contracts'
import type { PartnerLifecycleAccount, PartnerLifecycleSite } from '@gscdump/contracts/partner'
import type { SiteDataFacts, SiteDataStatesFacts, SiteDataView } from '../src/lifecycle'
import type { GscdumpV1OperationResponse } from '../src/v1/http'
import { describe, expectTypeOf, it } from 'vitest'
import { resolveSiteDataStates, viewOf } from '../src/lifecycle'

type Lifecycle = GscdumpV1OperationResponse<'partner.users.lifecycle.get'>['data']

describe('Site data state types', () => {
  it('takes a v1 lifecycle Site and the host\'s own Site as they are', () => {
    expectTypeOf(resolveSiteDataStates).toBeCallableWith({ account: {} as Lifecycle['account'], site: {} as Lifecycle['sites'][number], readAt: 0 })
    expectTypeOf(resolveSiteDataStates).toBeCallableWith({ account: {} as PartnerLifecycleAccount, site: {} as PartnerLifecycleSite, readAt: 0 })
    expectTypeOf<ReturnType<typeof resolveSiteDataStates>>().toEqualTypeOf<SiteDataStatesFacts>()
  })

  it('lets a client read everything a host may send', () => {
    expectTypeOf<PartnerLifecycleSite['dataStates']>().toEqualTypeOf<SiteDataStates | undefined>()
    expectTypeOf<SiteDataStates>().toExtend<SiteDataStatesClient>()
    expectTypeOf<keyof SiteDataStates>().toEqualTypeOf<SiteDataSet>()
  })

  it('makes a caller handle a time that is not known', () => {
    expectTypeOf<Extract<SiteDataView, { _tag: 'no_data' }>['askedAt']>().toEqualTypeOf<number | null>()
  })

  it('keeps the consumer\'s own dependency ids', () => {
    type Id = 'search-console' | 'bing'
    const view = viewOf({} as SiteDataFacts<Id>, 0)
    expectTypeOf(view).toEqualTypeOf<SiteDataView<Id>>()
    expectTypeOf<Extract<SiteDataView<Id>, { _tag: 'unconnected' }>['via']>().toEqualTypeOf<Id | undefined>()
  })
})
