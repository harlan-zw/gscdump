import type { ManifestEntry, ParquetCodec, Row } from './storage'
import { newestFirst, partitionSpan } from './compaction'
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

function refreshed(file: ManifestEntry, day: string): number {
  return file.dateRefreshes?.[day] ?? file.refreshedAt ?? file.createdAt
}

/** Moving a day to a different tier must never change its refresh priority. */
function prefer(a: ManifestEntry, b: ManifestEntry, day: string): boolean {
  // A legacy file records when it was compacted, not when its rows were fetched.
  // Only a file with known dates has reliable evidence of a refresh.
  const known = Number(!!knownDates(a)) - Number(!!knownDates(b))
  if (known)
    return known > 0
  const time = refreshed(a, day) - refreshed(b, day)
  if (time)
    return time > 0
  const tier = (partitionSpan(a.partition)?.rank ?? 0) - (partitionSpan(b.partition)?.rank ?? 0)
  return tier ? tier < 0 : a.objectKey < b.objectKey
}

/**
 * The winning file owns every key on that day, including removed keys.
 * A legacy scan can prove presence but cannot distinguish a missing day
 * from an empty refresh. Never fill that gap with a competing older file.
 */
export function dateExclusions(files: ManifestEntry[], dates: string[][], range?: { start: string, end: string }): string[][] {
  const owners = new Map<string, number>()
  const exclusions = files.map((): string[] => [])
  const legacy = files.filter(file => !knownDates(file))
  for (const [index, file] of files.entries()) {
    const source = inferSearchType(file)
    for (const day of dates[index]!) {
      if (range && (day < range.start || day > range.end))
        continue
      const key = `${source}/${day}`
      const other = owners.get(key)
      if (other !== undefined && prefer(files[other]!, file, day)) {
        exclusions[index]!.push(day)
        continue
      }
      if (other !== undefined)
        exclusions[other]!.push(day)
      owners.set(key, index)
    }
  }
  if (legacy.length) {
    for (const [key, index] of owners) {
      const day = key.slice(key.indexOf('/') + 1)
      const winner = files[index]!
      if (legacy.some(other => inferSearchType(other) === inferSearchType(winner) && prefer(other, winner, day) && mayContain(other, day)))
        throw new Error(`Incomplete Store coverage for ${day}. Sync this day again to resolve overlapping legacy files.`)
    }
  }
  return exclusions
}

/** Dates a legacy file owns without rows, such as a day emptied by a URL purge. */
export function ownedDates(file: ManifestEntry): string[] {
  return knownDates(file) ?? Object.keys(file.dateRefreshes ?? {})
}

function dayOf(row: Row): string | undefined {
  const value: unknown = row.date
  if (value instanceof Date)
    return value.toISOString().slice(0, 10)
  return typeof value === 'string' ? value.slice(0, 10) : undefined
}

/** Keep ownership of legacy days that a rewrite left without rows. */
export function emptiedDateRefreshes(file: ManifestEntry, before: Row[], after: Row[]): Record<string, number> | undefined {
  if (knownDates(file) || !partitionSpan(file.partition))
    return file.dateRefreshes
  const remaining = new Set(after.map(dayOf))
  const emptied = [...new Set(before.map(dayOf))].filter((day): day is string => !!day && !remaining.has(day))
  if (!emptied.length)
    return file.dateRefreshes
  return { ...Object.fromEntries(emptied.map(day => [day, refreshed(file, day)])), ...file.dateRefreshes }
}

/** A compaction bucket contains one tier and one search type. */
export function refreshTimes(files: ManifestEntry[], dates: string[][]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const [index, days] of dates.entries()) {
    for (const day of days)
      result[day] = Math.max(result[day] ?? -Infinity, refreshed(files[index]!, day))
  }
  return result
}

export function fullyReplaced(entries: ManifestEntry[]): ManifestEntry[] {
  const files = entries.filter(file => knownDates(file))
  const dates = files.map(file => knownDates(file)!)
  const excluded = dateExclusions(files, dates)
  return files.filter((_, i) => dates[i]!.length === excluded[i]!.length)
}

interface CompactionPlan {
  files: ManifestEntry[]
  coveredDates?: string[]
  dateRefreshes?: Record<string, number>
  resolveDates?: boolean
}

export function planCompaction(entries: ManifestEntry[], codec: ParquetCodec): CompactionPlan | undefined {
  const files = [...entries].sort(newestFirst)
  const dates = files.map(knownDates)
  if (!dates.every((days): days is string[] => days !== undefined)) {
    // Do not infer empty days from a legacy file or combine competing snapshots.
    if (dates.some(Boolean) || new Set(files.map(f => f.partition)).size !== files.length)
      return
    if (files.length === 1)
      return { files, dateRefreshes: files[0]!.dateRefreshes }
    // Scan actual dates to preserve refresh priority across month boundaries.
    return codec.supportsDateExclusions ? { files, resolveDates: true } : undefined
  }
  const dateRefreshes = refreshTimes(files, dates)
  const coveredDates = Object.keys(dateRefreshes).sort()
  const overlaps = coveredDates.length !== dates.reduce((count, days) => count + days.length, 0)
  if (!overlaps || codec.supportsDateExclusions)
    return { files, coveredDates, dateRefreshes, resolveDates: overlaps }
}
