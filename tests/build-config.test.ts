import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { checkEdgeExports, checkPackageTreeShaking } from '../scripts/build-config'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory =>
    rm(directory, { recursive: true, force: true }),
  ))
})

describe('shared package build config', () => {
  it('accepts a bin-only package without importable exports', async () => {
    const packageDir = await mkdtemp(join(tmpdir(), 'gscdump-bin-only-'))
    temporaryDirectories.push(packageDir)

    const result = await checkPackageTreeShaking({
      pkg: {
        name: 'bin-only-fixture',
        sideEffects: false,
        exports: {},
        bin: {
          fixture: './bin/fixture.mjs',
        },
      },
      pkgDir: packageDir,
    })

    expect(result._tag).toBe('TreeShakable')
  })

  it('detects import-time effects even when package metadata declares none', async () => {
    const packageDir = await mkdtemp(join(tmpdir(), 'gscdump-tree-shake-'))
    temporaryDirectories.push(packageDir)
    await mkdir(join(packageDir, 'dist'))
    await writeFile(
      join(packageDir, 'dist/index.mjs'),
      'globalThis.gscdumpBuildConfigTest = true\nexport const value = 1\n',
    )

    const result = await checkPackageTreeShaking({
      pkg: {
        name: 'side-effect-fixture',
        sideEffects: false,
        exports: {
          '.': {
            import: './dist/index.mjs',
          },
        },
      },
      pkgDir: packageDir,
    })

    expect(result._tag).toBe('TreeShakeError')
  })

  it.each(['native', 'slashes', 'relative'])('resolves a package using %s paths before checking effects', async (format) => {
    const packageDir = await mkdtemp(join(tmpdir(), 'gscdump build paths '))
    temporaryDirectories.push(packageDir)
    await mkdir(join(packageDir, 'dist'))
    await writeFile(join(packageDir, 'dist/index.mjs'), 'export const value = 1\n')
    const pkgDir = format === 'relative'
      ? relative(process.cwd(), packageDir)
      : format === 'slashes' ? packageDir.replaceAll('\\', '/') : packageDir

    const result = await checkPackageTreeShaking({
      pkg: { name: 'pure-fixture', sideEffects: false, exports: { '.': './dist/index.mjs' } },
      pkgDir,
    })

    expect(result).toEqual({ _tag: 'TreeShakable' })
  })
})

describe('exports that must run without Node', () => {
  async function check(name: string, files: Record<string, string>): Promise<Awaited<ReturnType<typeof checkEdgeExports>>> {
    const pkgDir = await mkdtemp(join(tmpdir(), 'gscdump-edge-'))
    temporaryDirectories.push(pkgDir)
    await mkdir(join(pkgDir, 'dist'))
    for (const [file, code] of Object.entries(files))
      await writeFile(join(pkgDir, 'dist', file), `${code}\n`)
    return checkEdgeExports({
      pkg: { name, exports: { '.': { import: './dist/index.mjs' }, './node': './dist/node.mjs' } },
      pkgDir,
    })
  }
  const other = { 'node.mjs': 'export const other = 1' }

  it.each([
    ['a builtin behind a second file', { 'index.mjs': 'export { read } from \'./read.mjs\'', 'read.mjs': 'import { readFile } from \'node:fs/promises\'\nexport const read = () => readFile(\'a\')' }, 'node:fs/promises'],
    ['a builtin without the node: prefix', { 'index.mjs': 'import fs from \'fs\'\nexport const read = () => fs' }, 'fs'],
    ['a builtin that loads later', { 'index.mjs': 'export const read = () => import(\'node:fs\')' }, 'node:fs'],
    ['an unused builtin', { 'index.mjs': 'import \'node:fs\'\nexport const value = 1' }, 'node:fs'],
    ['the Node export of another package', { 'index.mjs': 'export * from \'@gscdump/engine/node\'' }, '@gscdump/engine/node'],
    ['the Node build of DuckDB', { 'index.mjs': 'export const open = () => import(\'@duckdb/node-api\')' }, '@duckdb/node-api'],
  ])('refuses %s', async (_, files, reached) => {
    expect(await check('edge-fixture', { ...other, ...files })).toEqual({ _tag: 'NeedsNode', details: `edge-fixture reaches ${reached}` })
  })

  it('allows a builtin in an export that says it needs Node', async () => {
    const files = { 'index.mjs': 'export const value = 1', 'node.mjs': 'export * from \'node:fs\'' }

    expect(await check('@gscdump/engine', files)).toEqual({ _tag: 'EdgeSafe' })
    expect(await check('edge-fixture', files)).toEqual({ _tag: 'NeedsNode', details: 'edge-fixture/node reaches node:fs' })
  })
})
