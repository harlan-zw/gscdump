import type { DuckDBHandle } from './duckdb'
import type { ManifestEntry } from './storage'
import { dateExclusions, knownDates, refreshTimes } from './date-ownership'
import { sqlEscape } from './sql-bind'

/** Read only the date column for legacy files that lack a coverage record. */
export async function disjointScan(
  db: DuckDBHandle,
  paths: string[],
  files: ManifestEntry[],
  range?: { start: string, end: string },
): Promise<{ scan?: string, dateRefreshes?: Record<string, number> }> {
  const dates = files.map(file => knownDates(file) ?? [])
  const queries = paths.flatMap((path, i) => knownDates(files[i]!)
    ? []
    : [`SELECT DISTINCT ${i} AS idx, CAST(date AS DATE)::VARCHAR AS day FROM read_parquet('${sqlEscape(path)}')`])
  if (queries.length) {
    const rows = await db.query(queries.join(' UNION ALL '))
    for (const row of rows)
      dates[Number(row.idx)]!.push(String(row.day))
  }
  const exclusions = dateExclusions(files, dates, range)
  return {
    scan: exclusions.some(days => days.length) ? filteredScan(paths, exclusions) : undefined,
    dateRefreshes: range ? undefined : refreshTimes(files, dates),
  }
}

function filteredScan(paths: string[], exclusions: string[][]): string {
  const ordinary: string[] = []
  const scans: string[] = []
  for (const [i, path] of paths.entries()) {
    const days = exclusions[i]
    if (!days?.length) {
      ordinary.push(path)
      continue
    }
    const skipped = days.map(day => `'${sqlEscape(day)}'`).join(', ')
    scans.push(`SELECT * FROM read_parquet('${sqlEscape(path)}') WHERE date NOT IN (${skipped})`)
  }
  if (ordinary.length) {
    const files = ordinary.map(path => `'${sqlEscape(path)}'`).join(', ')
    scans.push(`SELECT * FROM read_parquet([${files}], union_by_name = true)`)
  }
  return `(${scans.join(' UNION ALL BY NAME ')})`
}
