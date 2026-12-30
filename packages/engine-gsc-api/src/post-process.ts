import type { BuilderState, FilterInput, InternalFilter } from 'gscdump/query'
import { getInternalFilters, matchesTopLevelPage, metricValue } from '@gscdump/engine/resolver'
import { normalizeFilter } from 'gscdump/query'

type Row = Record<string, unknown>
type RowMatcher = (row: Row) => boolean

/**
 * A filter that Google's API does not have. Google applies every other filter before it
 * answers, with its own rules: RE2 with `(?i)`, and a `contains` that ignores case. A second
 * test in JavaScript throws or drops rows, so no other filter can reach the returned rows.
 */
export type LocalFilter = InternalFilter & { operator: Extract<InternalFilter['operator'], `metric${string}` | 'topLevel'> }

function isLocalFilter(filter: InternalFilter): filter is LocalFilter {
  return filter.operator.startsWith('metric') || filter.operator === 'topLevel'
}

export function localFiltersOf(filter: FilterInput | undefined): LocalFilter[] {
  return getInternalFilters(normalizeFilter(filter)).filter(isLocalFilter)
}

function compileLocalFilter(filter: LocalFilter): RowMatcher {
  const { dimension } = filter
  const target = Number(filter.expression)
  switch (filter.operator) {
    case 'metricGte':
      return row => metricValue(row, dimension) >= target
    case 'metricGt':
      return row => metricValue(row, dimension) > target
    case 'metricLte':
      return row => metricValue(row, dimension) <= target
    case 'metricLt':
      return row => metricValue(row, dimension) < target
    case 'metricBetween': {
      const target2 = Number(filter.expression2)
      return (row) => {
        const value = metricValue(row, dimension)
        return value >= target && value <= target2
      }
    }
    case 'topLevel':
      return matchesTopLevelPage
  }
}

interface IndexedRow {
  row: Row
  index: number
}

/** Keep the best k rows in a max-heap whose root is the current worst row. */
function selectTopK(rows: Row[], k: number, compareRows: (a: Row, b: Row) => number): Row[] {
  const heap: IndexedRow[] = []
  const compare = (a: IndexedRow, b: IndexedRow): number => compareRows(a.row, b.row) || a.index - b.index
  const siftUp = (start: number): void => {
    let child = start
    while (child > 0) {
      const parent = (child - 1) >>> 1
      if (compare(heap[parent]!, heap[child]!) >= 0)
        break
      const swap = heap[parent]!
      heap[parent] = heap[child]!
      heap[child] = swap
      child = parent
    }
  }
  const siftDown = (): void => {
    let parent = 0
    while (true) {
      const left = parent * 2 + 1
      if (left >= heap.length)
        return
      const right = left + 1
      const worse = right < heap.length && compare(heap[right]!, heap[left]!) > 0 ? right : left
      if (compare(heap[parent]!, heap[worse]!) >= 0)
        return
      const swap = heap[parent]!
      heap[parent] = heap[worse]!
      heap[worse] = swap
      parent = worse
    }
  }

  for (let index = 0; index < rows.length; index++) {
    const candidate = { row: rows[index]!, index }
    if (heap.length < k) {
      heap.push(candidate)
      siftUp(heap.length - 1)
    }
    else if (compare(candidate, heap[0]!) < 0) {
      heap[0] = candidate
      siftDown()
    }
  }

  heap.sort(compare)
  return heap.map(entry => entry.row)
}

export function applyBuilderStatePostProcessing(
  rows: Row[],
  filters: readonly LocalFilter[],
  state: Pick<BuilderState, 'dimensions' | 'orderBy' | 'rowLimit' | 'startRow'>,
): Row[] {
  const matchers = filters.map(compileLocalFilter)
  const column = state.orderBy?.column ?? 'clicks'
  const dir = state.orderBy?.dir ?? 'desc'
  const checkFiniteOrderValues = column !== 'date' && state.rowLimit !== undefined
  let hasNonFiniteOrderValue = false

  const filtered: Row[] = []
  for (const row of rows) {
    if (!matchers.every(matches => matches(row)))
      continue
    filtered.push(row)
    if (checkFiniteOrderValues && !Number.isFinite(metricValue(row, column)))
      hasNonFiniteOrderValue = true
  }

  // Each page re-fetches from Google, which may return tied rows in any
  // order. Break ties on the grouped dimensions ascending, as the SQL engines
  // do, so pages partition the result instead of repeating or dropping keys.
  const tieDimensions = [...new Set(state.dimensions)].filter(dimension => dimension !== column)
  const compareTies = (a: Row, b: Row): number => {
    for (const dimension of tieDimensions) {
      const left = String(a[dimension] ?? '')
      const right = String(b[dimension] ?? '')
      if (left !== right)
        return left < right ? -1 : 1
    }
    return 0
  }
  const compareRows = (a: Row, b: Row): number => {
    const left = column === 'date'
      ? String(a.date ?? '')
      : metricValue(a, column)
    const right = column === 'date'
      ? String(b.date ?? '')
      : metricValue(b, column)

    if (left === right)
      return compareTies(a, b)
    if (dir === 'asc')
      return left < right ? -1 : 1
    return left > right ? -1 : 1
  }

  const offset = Math.max(0, Number(state.startRow ?? 0))
  const limit = Math.max(0, Number((state.rowLimit ?? filtered.length) || 0))
  if (limit === 0)
    return []

  const requested = offset + limit
  // A bounded heap avoids sorting the discarded tail for normal paginated
  // queries. Full sort remains faster when the requested prefix is large.
  const useTopK = Number.isInteger(requested)
    && requested > 0
    && requested < filtered.length / 2
    && !hasNonFiniteOrderValue
  const ordered = useTopK
    ? selectTopK(filtered, requested, compareRows)
    : filtered.sort(compareRows)
  return ordered.slice(offset, offset + limit)
}
