import type { HttpV1RouteSurfaceName } from './route-surfaces'
import { unknownHttpV1OperationError } from './http-operation-error'
import { OPERATION_ROUTES } from './route-catalog.generated'
import { GSCDUMP_V1_ROUTE_SURFACES } from './route-surfaces'

export type HttpV1RouteMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST'
export type { HttpV1RouteSurfaceName } from './route-surfaces'

export const GSCDUMP_V1_ROUTE_CATALOG = {
  surfaces: GSCDUMP_V1_ROUTE_SURFACES,
  operations: OPERATION_ROUTES,
} as const

export type GscdumpV1RouteOperationId = keyof typeof GSCDUMP_V1_ROUTE_CATALOG.operations

export type GscdumpV1Route<TId extends GscdumpV1RouteOperationId = GscdumpV1RouteOperationId>
  = TId extends GscdumpV1RouteOperationId
    ? { id: TId } & typeof GSCDUMP_V1_ROUTE_CATALOG.operations[TId]
    : never

export function getGscdumpV1Route<const TId extends GscdumpV1RouteOperationId>(
  id: TId,
): GscdumpV1Route<TId> {
  const operations = GSCDUMP_V1_ROUTE_CATALOG.operations as Readonly<Record<string, { surface: HttpV1RouteSurfaceName, method: HttpV1RouteMethod, template: `/${string}` }>>
  if (!Object.hasOwn(operations, id))
    throw unknownHttpV1OperationError(id)
  return { id, ...operations[id]! } as GscdumpV1Route<TId>
}
