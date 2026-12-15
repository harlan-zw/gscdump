import type { ManifestEntry, ParquetCodec } from './storage'
import { newestFirst, overlappingDateFiles, partitionSpan } from './compaction'
import { inferSearchType, mondayOfWeek } from './layout'

export function knownDates(file: ManifestEntry): string[] | undefined {
  return file.partition.startsWith('daily/') ? [file.partition.slice(6)] : file.coveredDates
}

/** A compacted week may carry its final days into the next month or quarter. */
function mayContain(file: ManifestEntry, day: string): boolean {
  const span = partitionSpan(file.partition)
  if (!span)
    return false
  // Compaction assigns entire weeks to their Monday's month and quarter.
  // Only an actual row can prove ownership outside those bounds.
  const ms = Date.parse(span.rank < 2 ? day : mondayOfWeek(day))
  return ms >= span.startMs && ms <= span.endMs
}

/**
 * The first file owns every key for its day, even if no rows survived.
 * A legacy parquet scan can prove presence but cannot distinguish a missing
 * day from an empty refresh. Never fill that gap with a competing older file.
 */
export function dateExclusions(files: ManifestEntry[], dates: string[][], range?: { start: string, end: string }): string[][] {
  const seen = new Set<string>()
  const legacy: ManifestEntry[] = []
  return files.map((file, index) => {
    const source = inferSearchType(file)
    const excluded: string[] = []
    for (const day of dates[index]!) {
      if (range && (day < range.start || day > range.end))
        continue
      const key = `${source}/${day}`
      if (seen.has(key)) {
        excluded.push(day)
        continue
      }
      if (legacy.some(other => inferSearchType(other) === source && mayContain(other, day)))
        throw new Error(`Incomplete Store coverage for ${day}. Sync this day again to resolve overlapping legacy files.`)
      seen.add(key)
    }
    if (!knownDates(file))
      legacy.push(file)
    return excluded
  })
}

interface CompactionPlan {
  files: ManifestEntry[]
  coveredDates?: string[]
  resolveDates?: boolean
}

/** Each bucket has one input tier and one search type. */
export function planCompaction(entries: ManifestEntry[], codec: ParquetCodec): CompactionPlan | undefined {
  const files = [...entries].sort(newestFirst)
  const dates = files.map(knownDates)
  if (!dates.every((days): days is string[] => days !== undefined)) {
    // Never lose known empty days or collapse competing legacy versions.
    if (dates.some(Boolean) || new Set(files.map(f => f.partition)).size !== files.length)
      return
    // Adjacent months have distinct Mondays. A calendar backfill can still
    // contain the previous month's final Sunday. Check its actual dates.
    if (overlappingDateFiles(files))
      return codec.supportsDateExclusions ? { files, resolveDates: true } : undefined
    return { files }
  }
  const coveredDates = [...new Set(dates.flat())].sort()
  if (coveredDates.length === dates.reduce((count, days) => count + days.length, 0))
    return { files, coveredDates }
  if (codec.supportsDateExclusions)
    return { files, coveredDates, resolveDates: true }
}
