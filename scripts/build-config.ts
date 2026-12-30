import type { BuildConfig } from 'obuild/config'
import { Buffer } from 'node:buffer'
import { isBuiltin } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { rolldown } from 'rolldown'

/**
 * Every export that needs Node. Each other export must run in a browser and in workerd,
 * so the build of its package fails when it reaches Node. ARCHITECTURE.md lists them for readers.
 */
const NODE_EXPORTS: ReadonlySet<string> = new Set([
  '@gscdump/devframe',
  '@gscdump/devframe/nuxt',
  '@gscdump/devframe/vite',
  '@gscdump/engine/filesystem',
  '@gscdump/engine/node',
  '@gscdump/engine/sink-node',
])

export interface TreeShakeBuildContext {
  pkg: {
    bin?: unknown
    name?: string
    sideEffects?: unknown
    exports?: unknown
  }
  pkgDir: string
}

type EdgeCheckResult
  = | { _tag: 'EdgeSafe' }
    | { _tag: 'NeedsNode', details: string }

type TreeShakeCheckResult
  = | { _tag: 'TreeShakable' }
    | { _tag: 'TreeShakeError', details: string }

function runtimeExportTarget(value: unknown): string | null {
  if (typeof value === 'string')
    return value.endsWith('.mjs') ? value : null
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return null

  const conditions = value as Record<string, unknown>
  return runtimeExportTarget(conditions.import) ?? runtimeExportTarget(conditions.default)
}

function runtimeExportTargets(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return []

  return [...new Set(
    Object.values(value as Record<string, unknown>)
      .map(runtimeExportTarget)
      .filter((target): target is string => target !== null),
  )]
}

function hasBinTarget(value: unknown): boolean {
  if (typeof value === 'string')
    return value.length > 0
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return false
  return Object.values(value as Record<string, unknown>)
    .some(target => typeof target === 'string' && target.length > 0)
}

function isExternal(packageRoot: string, id: string): boolean {
  if (id[0] === '.')
    return false
  if (!isAbsolute(id))
    return true
  const child = relative(packageRoot, id)
  return child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)
}

/** Every module outside the package that an entry can load, now or later. */
async function reachedModules(packageDir: string, target: string): Promise<string[]> {
  const packageRoot = resolve(packageDir)
  const reached = new Set<string>()
  const bundle = await rolldown({
    cwd: packageRoot,
    input: resolve(packageRoot, target),
    logLevel: 'silent',
    platform: 'neutral',
    external: (id) => {
      const external = isExternal(packageRoot, id)
      if (external)
        reached.add(id)
      return external
    },
  })
  await bundle.generate({ codeSplitting: false }).finally(() => bundle.close())
  return [...reached].sort()
}

function needsNode(specifier: string): boolean {
  return isBuiltin(specifier) || specifier.startsWith('@duckdb/node-') || NODE_EXPORTS.has(specifier)
}

export async function checkEdgeExports(ctx: Pick<TreeShakeBuildContext, 'pkgDir'> & { pkg: { name?: string, exports?: unknown } }): Promise<EdgeCheckResult> {
  const { exports } = ctx.pkg
  if (!exports || typeof exports !== 'object' || Array.isArray(exports))
    return { _tag: 'EdgeSafe' }
  const checked = await Promise.all(Object.entries(exports).map(async ([subpath, value]) => {
    const name = `${ctx.pkg.name ?? ctx.pkgDir}${subpath.slice(1)}`
    const target = runtimeExportTarget(value)
    if (target === null || NODE_EXPORTS.has(name))
      return []
    return (await reachedModules(ctx.pkgDir, target)).filter(needsNode).map(specifier => `${name} reaches ${specifier}`)
  }))
  const violations = checked.flat()
  return violations.length > 0 ? { _tag: 'NeedsNode', details: violations.join('\n') } : { _tag: 'EdgeSafe' }
}

async function emittedSideEffects(packageDir: string, target: string): Promise<{
  bytes: number
  modules: string[]
}> {
  const packageRoot = resolve(packageDir)
  const entry = resolve(packageRoot, target)
  const bundle = await rolldown({
    cwd: packageRoot,
    input: '#side-effect-entry',
    logLevel: 'silent',
    platform: 'neutral',
    external: id => isExternal(packageRoot, id),
    plugins: [{
      name: 'side-effect-entry',
      resolveId(id) {
        if (id === '#side-effect-entry')
          return id
      },
      load(id) {
        if (id === '#side-effect-entry')
          return `import ${JSON.stringify(entry)}`
      },
    }],
  })
  const { output } = await bundle.generate({ codeSplitting: false })
    .finally(() => bundle.close())
  const chunks = output.filter(item => item.type === 'chunk')

  return {
    bytes: chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.code.trim()), 0),
    modules: [...new Set(chunks.flatMap(chunk =>
      Object.entries(chunk.modules)
        .filter(([, module]) => module.renderedLength > 0)
        .map(([id]) => relative(packageRoot, id)),
    ))].sort(),
  }
}

export async function checkPackageTreeShaking(ctx: TreeShakeBuildContext): Promise<TreeShakeCheckResult> {
  const packageName = ctx.pkg.name ?? ctx.pkgDir

  if (ctx.pkg.sideEffects !== false) {
    return {
      _tag: 'TreeShakeError',
      details: `${packageName}: package.json must declare "sideEffects": false`,
    }
  }

  const targets = runtimeExportTargets(ctx.pkg.exports)
  if (targets.length === 0) {
    if (hasBinTarget(ctx.pkg.bin))
      return { _tag: 'TreeShakable' }
    return {
      _tag: 'TreeShakeError',
      details: `${packageName}: package.json has no ESM export targets`,
    }
  }

  const results = await Promise.all(targets.map(async target => ({
    ...await emittedSideEffects(ctx.pkgDir, target),
    target,
  })))
  const failures = results.filter(result => result.bytes > 0)
  if (failures.length > 0) {
    return {
      _tag: 'TreeShakeError',
      details: failures.map((failure) => {
        const listedModules = failure.modules.slice(0, 8).join(', ')
        const remainingModules = failure.modules.length - 8
        const moduleSummary = remainingModules > 0
          ? `${listedModules}, +${remainingModules} more`
          : listedModules
        return `${packageName} ${failure.target}: ${failure.bytes} side-effect bytes (${moduleSummary})`
      }).join('\n'),
    }
  }

  return { _tag: 'TreeShakable' }
}

export function defineBuildConfig(config: BuildConfig): BuildConfig {
  const configuredEntries = config.hooks?.entries
  const configuredOutput = config.hooks?.rolldownOutput
  const configuredEnd = config.hooks?.end

  return {
    ...config,
    hooks: {
      ...config.hooks,
      async entries(entries, ctx) {
        await configuredEntries?.(entries, ctx)
        for (const entry of entries) {
          if (entry.type !== 'bundle' || entry.dts === false)
            continue

          entry.dts = {
            ...(typeof entry.dts === 'object' ? entry.dts : {}),
            generator: 'tsgo',
            tsgo: { moduleUrl: import.meta.resolve('@typescript/native') },
          }
        }
      },
      async rolldownOutput(output, build, ctx) {
        await configuredOutput?.(output, build, ctx)
        output.preserveModules = true
        output.preserveModulesRoot = resolve(ctx.pkgDir, 'src')
        delete output.codeSplitting
      },
      async end(ctx) {
        await configuredEnd?.(ctx)
        const result = await checkPackageTreeShaking(ctx)
        if (result._tag === 'TreeShakeError')
          throw new Error(result.details)
        const edge = await checkEdgeExports(ctx)
        if (edge._tag === 'NeedsNode')
          throw new Error(`${edge.details}\nThese exports must run in a browser and in workerd. Move the code to an export in NODE_EXPORTS (scripts/build-config.ts).`)
      },
    },
  }
}
