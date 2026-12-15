import type { ManifestEntry, ParquetCodec } from './storage'
import { MS_PER_DAY } from 'gscdump/dates'
import { newestFirst, overlappingDateFiles, partitionSpan } from './compaction'
import { inferSearchType } from './layout'

export function knownDates(file: ManifestEntry): string[] | undefined {
  return file.partition.startsWith('daily/') ? [file.partition.slice(6)] : file.coveredDates
}

/** A compacted week may carry its final days into the next month or quarter. */
function mayContain(file: ManifestEntry, day: string): boolean {
  const span = partitionSpan(file.partition)
  if (!span)
    return false
  const spill = span.rank < 2 ? 0 : (7 - new Date(span.endMs).getUTCDay()) % 7
  const ms = Date.parse(day)
  return ms >= span.startMs && ms <= span.endMs + spill * MS_PER_DAY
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
  excludedDates?: string[][]
}

/** Each bucket has one input tier and one search type. */
export function planCompaction(entries: ManifestEntry[], codec: ParquetCodec): CompactionPlan | undefined {
  const files = [...entries].sort(newestFirst)
  const dates = files.map(knownDates)
  if (!dates.every((days): days is string[] => days !== undefined)) {
    // Never lose known empty days or collapse competing legacy versions.
    if (dates.some(Boolean) || overlappingDateFiles(files))
      return
    return { files }
  }
  const coveredDates = [...new Set(dates.flat())].sort()
  const excludedDates = dateExclusions(files, dates)
  if (!excludedDates.some(days => days.length))
    return { files, coveredDates }
  if (codec.supportsDateExclusions)
    return { files, coveredDates, excludedDates }
}
