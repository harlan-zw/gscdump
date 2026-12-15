import type { DuckDBHandle } from './duckdb'
import type { ManifestEntry } from './storage'
import { sqlEscape } from './sql-bind'

type DateFile = Pick<ManifestEntry, 'partition' | 'emptyDates'>

/**
 * Read only the date column of compacted files. A sparse weekly refresh
 * owns its actual days. A daily replacement owns its day even if empty.
 */
async function excludedDays(db: DuckDBHandle, paths: string[], partitions: DateFile[]): Promise<string[][]> {
  const dates = partitions.map(({ partition, emptyDates }) => partition.startsWith('daily/') ? [partition.slice(6)] : [...(emptyDates ?? [])])
  const queries = paths.flatMap((path, i) => partitions[i]!.partition.startsWith('daily/')
    ? []
    : [
        `SELECT DISTINCT ${i} AS idx, CAST(date AS DATE)::VARCHAR AS day FROM read_parquet('${sqlEscape(path)}')`,
      ])
  if (queries.length) {
    const rows = await db.query(queries.join(' UNION ALL '))
    for (const row of rows)
      dates[Number(row.idx)]!.push(String(row.day))
  }
  // The manifest orders candidates finest first, then newest within a tier.
  const seen = new Set<string>()
  return dates.map(days => days.filter((day) => {
    if (seen.has(day))
      return true
    seen.add(day)
    return false
  }))
}

export async function disjointScan(db: DuckDBHandle, paths: string[], partitions: DateFile[]): Promise<string | undefined> {
  // Keep the ordinary files in one scan. Only partially superseded
  // files need their own predicate, before any grouping or aggregation.
  const exclusions = await excludedDays(db, paths, partitions)
  if (exclusions.every(days => !days.length))
    return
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
