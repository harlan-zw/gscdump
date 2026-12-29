import type { GSCDUMP_V1_SDK_METHODS } from '@gscdump/contracts/v1/paths'
import type { GscdumpV1Client, GscdumpV1OperationId, GscdumpV1OperationInput, GscdumpV1OperationResponse } from '../src/v1/http'
import { describe, expectTypeOf, it } from 'vitest'

type Methods = typeof GSCDUMP_V1_SDK_METHODS
type MethodName = keyof Methods
type Input<TMethod extends MethodName> = Parameters<GscdumpV1Client[TMethod]>[0]
type Output<TMethod extends MethodName> = Awaited<ReturnType<GscdumpV1Client[TMethod]>>
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type InputOf<T> = T extends (input: infer TInput, ...rest: never[]) => unknown ? Exclude<TInput, undefined> : never
type OutputOf<T> = T extends (...args: never[]) => Promise<infer TOutput> ? TOutput : never
/** The table with one wrong operation, which shows that the comparison sees it. */
type OneWrong = { [TMethod in MethodName]: TMethod extends 'getCtrCurve' ? 'partner.sites.device.gap.get' : Methods[TMethod] }
type Taken = { [TMethod in MethodName]: InputOf<GscdumpV1Client[TMethod]> }
type Given = { [TMethod in MethodName]: OutputOf<GscdumpV1Client[TMethod]> }
type DeclaredInput = { [TMethod in MethodName]: GscdumpV1OperationInput<Methods[TMethod]> }
type DeclaredOutput = { [TMethod in MethodName]: GscdumpV1OperationResponse<Methods[TMethod]> }
type WrongOutput = { [TMethod in MethodName]: GscdumpV1OperationResponse<OneWrong[TMethod]> }
type DifferentInput = keyof { [TMethod in MethodName as Same<Taken[TMethod], DeclaredInput[TMethod]> extends true ? never : TMethod]: never }
type DifferentOutput = keyof { [TMethod in MethodName as Same<Given[TMethod], DeclaredOutput[TMethod]> extends true ? never : TMethod]: never }
type FoundWrong = keyof { [TMethod in MethodName as Same<Given[TMethod], WrongOutput[TMethod]> extends true ? never : TMethod]: never }

describe('the methods of the v1 client', () => {
  it('are one for each operation, each with the types of its operation', () => {
    expectTypeOf<Exclude<keyof GscdumpV1Client, 'execute'>>().toEqualTypeOf<MethodName>()
    expectTypeOf<Methods[MethodName]>().toEqualTypeOf<GscdumpV1OperationId>()
    expectTypeOf<DifferentInput>().toEqualTypeOf<never>()
    expectTypeOf<DifferentOutput>().toEqualTypeOf<never>()
    expectTypeOf<FoundWrong>().toEqualTypeOf<'getCtrCurve'>()
  })

  it('keep the names that differ from the protocol', () => {
    expectTypeOf<Output<'queryAnalyticsRows'>>().toEqualTypeOf<GscdumpV1OperationResponse<'analytics.rows.query'>>()
    expectTypeOf<Output<'queryAnalyticsReport'>>().toEqualTypeOf<GscdumpV1OperationResponse<'analytics.reports.query'>>()
    expectTypeOf<Output<'queryAnalyticsReportDetail'>>().toEqualTypeOf<GscdumpV1OperationResponse<'analytics.reports.detail.query'>>()
    expectTypeOf<Output<'getRealtimeStreamHead'>>().toEqualTypeOf<GscdumpV1OperationResponse<'realtime.stream.head.get'>>()
    expectTypeOf<Output<'createRealtimeTicket'>>().toEqualTypeOf<GscdumpV1OperationResponse<'realtime.tickets.create'>>()
  })

  it('take and give what a plain read declares', () => {
    expectTypeOf<Input<'getPositionDistribution'>['params']>().toEqualTypeOf<{ siteId: string }>()
    expectTypeOf<Input<'getPositionDistribution'>['query']>().toEqualTypeOf<{ startDate: string, endDate: string }>()
    expectTypeOf<Output<'getPositionDistribution'>['data']>().toEqualTypeOf<{
      distribution: { date: string, pos_1_3: number, pos_4_10: number, pos_11_20: number, pos_20_plus: number, total: number }[]
      meta: { siteUrl: string | null, syncStatus: string | null }
    }>()
    // A read without a query refuses one.
    expectTypeOf<Input<'getCanonicalMismatches'>['query']>().toEqualTypeOf<undefined>()
  })
})
