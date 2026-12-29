import type { ResolverAdapter, ResolverOptions, ResolverReadOptions } from './types'

/** A tenant value that the adapter's tables need. A missing one would read the rows of every tenant. */
export function requireTenantValue(
  value: string | number | undefined,
  name: 'siteId' | 'searchType',
  adapter: ResolverAdapter<any>,
): string | number {
  if (value === undefined)
    throw new Error(`[resolver] This read needs a ${name}: the tables of a "${adapter.scope}" adapter hold more than one.`)
  return value
}

/**
 * Resolver options for an adapter that is only known at run time. Throws when
 * the source does not name every tenant value that the adapter's tables need.
 */
export function resolverOptionsFor<TableKey extends string>(
  source: { adapter: ResolverAdapter<TableKey>, siteId?: string | number, searchType?: string | number },
  read: ResolverReadOptions = {},
): ResolverOptions<TableKey> {
  const { adapter, siteId, searchType } = source
  switch (adapter.scope) {
    case 'none':
      return { ...read, adapter }
    case 'site':
      return { ...read, adapter, siteId: requireTenantValue(siteId, 'siteId', adapter) }
    case 'site-and-type':
      return { ...read, adapter, siteId: requireTenantValue(siteId, 'siteId', adapter), searchType: requireTenantValue(searchType, 'searchType', adapter) }
  }
}
