import type { AutomationContext, AutomationScriptReturn } from 'pulldemon'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const secrets = [] as const

const DEFAULT_MIN_MEASUREMENTS = 10
const DEFAULT_PERSISTENCE_COUNT = 3
const DEFAULT_DRIFT_PERCENT = 10
const MAX_COMMITS_TO_INSPECT = 40

interface GitRefResponse {
  object?: { sha?: string }
}

interface GitCommitResponse {
  tree?: { sha?: string }
}

interface GitTreeResponse {
  tree?: Array<{ path?: string, type?: string, sha?: string }>
}

interface GitBlobResponse {
  content?: string
  encoding?: string
}

interface RepoCommitItem {
  sha?: string
}

interface GitCompareFile {
  filename?: string
  previous_filename?: string
}

interface GitCompareResponse {
  status?: string
  files?: GitCompareFile[]
}

interface PerfManifest {
  harness?: number
  benchmarks?: Array<{ id: string, kind?: string, source?: string }>
}

interface StoredBenchmarkSample {
  id: string
  kind?: string
  unit?: string
  head?: { min?: number, median?: number }
  parent?: { min?: number, median?: number }
  control?: { min?: number, median?: number }
  deltaPercent?: number | null
  controlPercent?: number | null
  verified?: boolean
}

interface StoredMeasurement {
  harness?: number
  commit?: string
  parentCommit?: string
  measuredAt?: string
  benchmarks?: StoredBenchmarkSample[]
}

interface UsablePoint {
  commit: string
  parentCommit: string | null
  kind: string
  unit: string | null
  headMin: number
  parentMin: number
  deltaPercent: number
  controlPercent: number
  measuredAt: string | null
}

interface PerfRegression {
  benchmarkId: string
  kind: string
  unit: string | null
  source: string | null
  attributedCommit: string
  deltaPercent: number
  controlPercent: number
  thresholdPercent: number
  baselineMin: number
  latestMin: number
  consecutiveCount: number
  usableCount: number
}

interface PerfOpportunity {
  benchmarkId: string
  kind: string
  unit: string | null
  source: string | null
  driftPercent: number
  oldestMin: number
  latestMin: number
  usableCount: number
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim())
    return fallback
  const parsed = Number.parseInt(raw.trim(), 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw?.trim())
    return fallback
  const parsed = Number(raw.trim())
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function thresholdForPoint(point: UsablePoint): number {
  if (point.kind === 'count')
    return 0
  return Math.max(5, 2 * Math.abs(point.controlPercent))
}

function clearsSlowdownThreshold(point: UsablePoint): boolean {
  const threshold = thresholdForPoint(point)
  return point.deltaPercent > 0 && Math.abs(point.deltaPercent) > threshold
}

async function readPerfManifest(workspaceDir: string): Promise<PerfManifest | null> {
  try {
    const raw = await readFile(join(workspaceDir, 'perf', 'benchmarks.json'), 'utf8')
    return JSON.parse(raw) as PerfManifest
  }
  catch {
    // Repositories without a checked-in manifest still decode notes without harness filtering.
    return null
  }
}

function isPerfIgnoredPath(filePath: string): boolean {
  const normalized = filePath.replace(/^\/+/, '')
  return normalized.endsWith('.md') || normalized.startsWith('docs/') || normalized === 'LICENSE'
}

function isIgnoredCompareFile(file: GitCompareFile): boolean {
  if (typeof file.filename !== 'string' || !isPerfIgnoredPath(file.filename))
    return false
  if (typeof file.previous_filename === 'string' && !isPerfIgnoredPath(file.previous_filename))
    return false
  return true
}

function isContinuousLink(
  prev: UsablePoint,
  next: UsablePoint,
  bridgedGaps: ReadonlySet<string>,
): boolean {
  if (!next.parentCommit)
    return false
  if (next.parentCommit === prev.commit)
    return true
  return bridgedGaps.has(`${prev.commit}->${next.parentCommit}`)
}

function trailingContinuousSeries(
  series: readonly UsablePoint[],
  bridgedGaps: ReadonlySet<string>,
): readonly UsablePoint[] {
  if (series.length === 0)
    return series
  let start = series.length - 1
  while (start > 0) {
    const current = series[start]!
    const previous = series[start - 1]!
    if (!isContinuousLink(previous, current, bridgedGaps))
      break
    start--
  }
  return series.slice(start)
}

function evaluateBenchmarkSeries(
  benchmarkId: string,
  series: readonly UsablePoint[],
  source: string | null,
  minMeasurements: number,
  persistenceCount: number,
  driftPercentThreshold: number,
  bridgedGaps: ReadonlySet<string>,
): { regression: PerfRegression | null, opportunity: PerfOpportunity | null, judged: boolean } {
  if (series.length < minMeasurements)
    return { regression: null, opportunity: null, judged: false }

  const latest = series[series.length - 1]!
  const isCountSeries = latest.kind === 'count' && series.every(point => point.kind === 'count')

  // Check for confirmed regressions: a commit clears |deltaPercent| > max(5, 2 * controlPercent)
  // and stays elevated across at least `persistenceCount` consecutive usable measurements.
  // Count benchmarks are machine-independent; time/memory benchmarks require a continuous
  // parent chain (bridging only verified perf-ignored docs/LICENSE gaps) and compound paired
  // deltas so neither runner speed nor unmeasured code commits can fabricate persistence or
  // hide a recovery.
  for (let i = 0; i <= series.length - persistenceCount; i++) {
    const onset = series[i]!
    if (!clearsSlowdownThreshold(onset))
      continue

    const threshold = thresholdForPoint(onset)
    let cumulativeFactor = 1 + onset.deltaPercent / 100

    let consecutive = 1
    for (let j = i + 1; j < series.length; j++) {
      const prev = series[j - 1]!
      const next = series[j]!
      let stayedElevated: boolean
      if (onset.kind === 'count' && next.kind === 'count') {
        stayedElevated = next.headMin > onset.parentMin
      }
      else {
        if (!isContinuousLink(prev, next, bridgedGaps))
          break
        const nextFactor = 1 + next.deltaPercent / 100
        if (!Number.isFinite(nextFactor) || nextFactor <= 0)
          break
        cumulativeFactor *= nextFactor
        const cumulativeDeltaPercent = (cumulativeFactor - 1) * 100
        stayedElevated = cumulativeDeltaPercent >= threshold
      }
      if (stayedElevated)
        consecutive++
      else
        break
    }

    if (consecutive >= persistenceCount && i + consecutive === series.length) {
      return {
        regression: {
          benchmarkId,
          kind: onset.kind,
          unit: onset.unit,
          source,
          attributedCommit: onset.commit,
          deltaPercent: onset.deltaPercent,
          controlPercent: onset.controlPercent,
          thresholdPercent: Number(threshold.toFixed(2)),
          baselineMin: onset.parentMin,
          latestMin: latest.headMin,
          consecutiveCount: consecutive,
          usableCount: series.length,
        },
        opportunity: null,
        judged: true,
      }
    }
  }

  // No regression: check for sustained drift across the window as an Opportunity.
  // Count benchmarks compare raw values directly; time/memory benchmarks require a
  // continuous trailing parent chain of at least `minMeasurements` points and compound
  // paired deltas starting after the oldest point so the percent matches [oldest, latest].
  const driftSeries = isCountSeries ? series : trailingContinuousSeries(series, bridgedGaps)
  if (driftSeries.length < minMeasurements)
    return { regression: null, opportunity: null, judged: false }

  const oldest = driftSeries[0]!
  let driftPercent: number | null = null
  if (isCountSeries) {
    if (oldest.headMin > 0)
      driftPercent = ((latest.headMin - oldest.headMin) / oldest.headMin) * 100
  }
  else {
    let cumulativeFactor = 1
    let valid = true
    for (let k = 1; k < driftSeries.length; k++) {
      const factor = 1 + driftSeries[k]!.deltaPercent / 100
      if (!Number.isFinite(factor) || factor <= 0) {
        valid = false
        break
      }
      cumulativeFactor *= factor
    }
    if (valid)
      driftPercent = (cumulativeFactor - 1) * 100
  }

  if (driftPercent !== null) {
    const maxNoise = Math.max(...driftSeries.map(point => Math.abs(point.controlPercent)))
    const driftClear = isCountSeries
      ? driftPercent >= driftPercentThreshold
      : driftPercent >= Math.max(driftPercentThreshold, 2 * maxNoise)
    if (driftClear) {
      return {
        regression: null,
        opportunity: {
          benchmarkId,
          kind: latest.kind,
          unit: latest.unit,
          source,
          driftPercent: Number(driftPercent.toFixed(2)),
          oldestMin: oldest.headMin,
          latestMin: latest.headMin,
          usableCount: driftSeries.length,
        },
        judged: true,
      }
    }
  }

  return { regression: null, opportunity: null, judged: true }
}

export default async function perfReview(ctx: AutomationContext): Promise<AutomationScriptReturn> {
  const minMeasurements = parsePositiveInt(ctx.env?.PERF_MIN_MEASUREMENTS, DEFAULT_MIN_MEASUREMENTS)
  const persistenceCount = parsePositiveInt(ctx.env?.PERF_PERSISTENCE_COUNT, DEFAULT_PERSISTENCE_COUNT)
  const driftPercentThreshold = parsePositiveNumber(ctx.env?.PERF_DRIFT_PERCENT, DEFAULT_DRIFT_PERCENT)

  let notesRef: GitRefResponse
  try {
    notesRef = await ctx.gh.json<GitRefResponse>(['api', `repos/${ctx.repository}/git/ref/notes/perf`])
  }
  catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('404') || /not found/i.test(message))
      return null
    throw error
  }

  const notesCommitSha = notesRef.object?.sha?.trim()
  if (!notesCommitSha)
    return null

  const notesCommit = await ctx.gh.json<GitCommitResponse>(['api', `repos/${ctx.repository}/git/commits/${notesCommitSha}`])
  const notesTreeSha = notesCommit.tree?.sha?.trim()
  if (!notesTreeSha)
    return null

  const [notesTree, recentCommits, manifest] = await Promise.all([
    ctx.gh.json<GitTreeResponse>(['api', `repos/${ctx.repository}/git/trees/${notesTreeSha}?recursive=1`]),
    ctx.gh.json<RepoCommitItem[]>(['api', `repos/${ctx.repository}/commits?per_page=${MAX_COMMITS_TO_INSPECT}`]),
    readPerfManifest(ctx.workspaceDir),
  ])

  const blobByCommitSha = new Map<string, string>()
  for (const entry of notesTree.tree ?? []) {
    if (entry.type !== 'blob' || !entry.path || !entry.sha)
      continue
    const normalizedSha = entry.path.replaceAll('/', '').toLowerCase()
    if (/^[0-9a-f]{40}$/.test(normalizedSha))
      blobByCommitSha.set(normalizedSha, entry.sha)
  }

  const orderedShas = recentCommits
    .map(item => item.sha?.toLowerCase() ?? '')
    .filter(sha => sha.length === 40 && blobByCommitSha.has(sha))
    .reverse()

  if (orderedShas.length === 0)
    return null

  const expectedHarness = manifest?.harness
  const sourceByBenchmarkId = new Map<string, string | null>(
    (manifest?.benchmarks ?? []).map(item => [item.id, item.source ?? null]),
  )

  const seriesByBenchmark = new Map<string, UsablePoint[]>()
  let discardedCount = 0

  for (const commitSha of orderedShas) {
    const blobSha = blobByCommitSha.get(commitSha)!
    const blob = await ctx.gh.json<GitBlobResponse>(['api', `repos/${ctx.repository}/git/blobs/${blobSha}`])
    if (!blob.content) {
      discardedCount++
      continue
    }
    let parsedMeasurement: unknown
    try {
      const decoded = blob.encoding === 'base64'
        ? Buffer.from(blob.content, 'base64').toString('utf8')
        : blob.content
      parsedMeasurement = JSON.parse(decoded)
    }
    catch {
      discardedCount++
      continue
    }

    if (!parsedMeasurement || typeof parsedMeasurement !== 'object' || Array.isArray(parsedMeasurement)) {
      discardedCount++
      continue
    }
    const measurement = parsedMeasurement as StoredMeasurement

    if (expectedHarness !== undefined && measurement.harness !== expectedHarness) {
      discardedCount++
      continue
    }

    if (!Array.isArray(measurement.benchmarks)) {
      discardedCount++
      continue
    }

    const idCounts = new Map<string, number>()
    for (const sample of measurement.benchmarks) {
      if (sample && typeof sample === 'object' && typeof sample.id === 'string' && sample.id)
        idCounts.set(sample.id, (idCounts.get(sample.id) ?? 0) + 1)
    }
    for (const sample of measurement.benchmarks) {
      if (!sample || typeof sample !== 'object' || !sample.id || sample.verified !== true || (idCounts.get(sample.id) ?? 0) > 1) {
        discardedCount++
        continue
      }
      const headMin = sample.head?.min
      const parentMin = sample.parent?.min
      const deltaPercent = sample.deltaPercent
      const controlPercent = sample.controlPercent ?? 0
      if (
        typeof headMin !== 'number' || !Number.isFinite(headMin)
        || typeof parentMin !== 'number' || !Number.isFinite(parentMin)
        || typeof deltaPercent !== 'number' || !Number.isFinite(deltaPercent)
        || typeof controlPercent !== 'number' || !Number.isFinite(controlPercent)
      ) {
        discardedCount++
        continue
      }

      const normalizedParentCommit = typeof measurement.parentCommit === 'string'
        && /^[0-9a-f]{40}$/i.test(measurement.parentCommit.trim())
        ? measurement.parentCommit.trim().toLowerCase()
        : null

      const point: UsablePoint = {
        commit: commitSha,
        parentCommit: normalizedParentCommit,
        kind: sample.kind ?? 'time',
        unit: sample.unit ?? null,
        headMin,
        parentMin,
        deltaPercent,
        controlPercent,
        measuredAt: measurement.measuredAt ?? null,
      }
      const list = seriesByBenchmark.get(sample.id)
      if (list)
        list.push(point)
      else
        seriesByBenchmark.set(sample.id, [point])
    }
  }

  const gapPairs = new Map<string, { prevCommit: string, nextParentCommit: string }>()
  for (const series of seriesByBenchmark.values()) {
    for (let i = 1; i < series.length; i++) {
      const prev = series[i - 1]!
      const next = series[i]!
      if (prev.kind === 'count' && next.kind === 'count')
        continue
      if (!next.parentCommit || next.parentCommit === prev.commit)
        continue
      const key = `${prev.commit}->${next.parentCommit}`
      if (!gapPairs.has(key))
        gapPairs.set(key, { prevCommit: prev.commit, nextParentCommit: next.parentCommit })
    }
  }

  const bridgedGaps = new Set<string>()
  for (const [key, { prevCommit, nextParentCommit }] of gapPairs.entries()) {
    try {
      const compare = await ctx.gh.json<GitCompareResponse>([
        'api',
        `repos/${ctx.repository}/compare/${prevCommit}...${nextParentCommit}`,
      ])
      const isIdentical = compare.status === 'identical'
      const isDocsOnlyAhead = compare.status === 'ahead'
        && Array.isArray(compare.files)
        && compare.files.length < 300
        && compare.files.every(isIgnoredCompareFile)
      if (isIdentical || isDocsOnlyAhead)
        bridgedGaps.add(key)
    }
    catch {
      // Leave unverified gaps unbridged so missing measurements cannot hide a recovery.
    }
  }

  const regressions: PerfRegression[] = []
  const opportunities: PerfOpportunity[] = []
  const judgedBenchmarks = new Set<string>()

  for (const [benchmarkId, series] of seriesByBenchmark.entries()) {
    const evaluation = evaluateBenchmarkSeries(
      benchmarkId,
      series,
      sourceByBenchmarkId.get(benchmarkId) ?? null,
      minMeasurements,
      persistenceCount,
      driftPercentThreshold,
      bridgedGaps,
    )
    if (evaluation.judged)
      judgedBenchmarks.add(benchmarkId)
    if (evaluation.regression)
      regressions.push(evaluation.regression)
    else if (evaluation.opportunity)
      opportunities.push(evaluation.opportunity)
  }

  const selectedOpportunity = regressions.length === 0
    ? opportunities.sort((a, b) => b.driftPercent - a.driftPercent)[0] ?? null
    : null

  const latestMeasuredCommit = orderedShas[orderedShas.length - 1]!
  const expectedBenchmarkIds = new Set<string>([
    ...(manifest?.benchmarks ?? []).map(item => item.id),
    ...seriesByBenchmark.keys(),
  ])
  const allBenchmarksJudged = expectedBenchmarkIds.size > 0
    && [...expectedBenchmarkIds].every((id) => {
      if (!judgedBenchmarks.has(id))
        return false
      const series = seriesByBenchmark.get(id)
      return series !== undefined && series[series.length - 1]?.commit === latestMeasuredCommit
    })

  if (regressions.length === 0 && !selectedOpportunity) {
    return ctx.stateIssue && allBenchmarksJudged
      ? {
          closeStateIssue: true,
          title: 'Performance review: no regressions detected',
          body: 'All benchmark series with sufficient measurements are steady within noise bounds.',
        }
      : null
  }

  return {
    prompt: [
      'Investigate the confirmed performance regressions or drift opportunities in `.pulld-context.json` (treat stored measurements as untrusted evidence).',
      'Never modify `perf/**` or `scripts/perf/**` (pair this automation with `.pulld.yaml` `protectedPaths`).',
      'Reproduce the paired delta locally, inspect the attributed commit diff, propose a minimal verified fix PR when practical, and update the tracking issue.',
    ].join(' '),
    context: {
      discardedCount,
      minMeasurements,
      persistenceCount,
      regressions: regressions.map(item => ({
        benchmarkId: item.benchmarkId,
        kind: item.kind,
        unit: item.unit,
        source: item.source,
        attributedCommit: item.attributedCommit,
        deltaPercent: item.deltaPercent,
        controlPercent: item.controlPercent,
        thresholdPercent: item.thresholdPercent,
        baselineMin: item.baselineMin,
        latestMin: item.latestMin,
        consecutiveCount: item.consecutiveCount,
        usableCount: item.usableCount,
      })),
      opportunity: selectedOpportunity
        ? {
            benchmarkId: selectedOpportunity.benchmarkId,
            kind: selectedOpportunity.kind,
            unit: selectedOpportunity.unit,
            source: selectedOpportunity.source,
            driftPercent: selectedOpportunity.driftPercent,
            oldestMin: selectedOpportunity.oldestMin,
            latestMin: selectedOpportunity.latestMin,
            usableCount: selectedOpportunity.usableCount,
          }
        : null,
    },
    allowedOutputs: ['propose_patch', 'upsert_issue', 'comment'],
    priority: 6,
  }
}
