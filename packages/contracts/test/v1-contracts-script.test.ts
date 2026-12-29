import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const contracts = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
let copy: string

/** A plain read as a person writes it, in a file of its own. */
function read(name: string, id: string, path: string): string {
  return `import { defineSiteRead } from '../define-site-read'
import { siteDataMeta } from '../operation-parts'

export const ${name} = defineSiteRead({
  id: '${id}',
  path: '${path}',
  scope: 'analytics:read',
  introduced: '10.1.0',
  query: null,
  response: { meta: siteDataMeta },
  reads: 'site.analytics',
  docs: { summary: 'Test', description: 'Test.', tags: ['Analytics'], example: { data: { meta: { siteUrl: null, syncStatus: null } } } },
})
`
}

const operationFile = (name: string) => join(copy, 'src/v1/operations', `${name}.ts`)
const generatedIndex = () => readFile(operationFile('index.generated'), 'utf8')

function run(...args: string[]) {
  const { status, stderr } = spawnSync(process.execPath, [join(copy, 'scripts/generate-v1-contracts.mjs'), ...args], { encoding: 'utf8' })
  return { status, stderr }
}

// The script writes files, so it runs on a copy of the package.
beforeAll(async () => {
  copy = await realpath(await mkdtemp(join(tmpdir(), 'gscdump-contracts-test-')))
  for (const part of ['scripts', 'src', 'generated'])
    await cp(join(contracts, part), join(copy, part), { recursive: true })
  await mkdir(join(copy, 'node_modules'))
  for (const name of ['rolldown', 'zod'])
    await symlink(dirname(require.resolve(`${name}/package.json`)), join(copy, 'node_modules', name))
})

afterEach(async () => {
  await rm(join(copy, 'src'), { recursive: true })
  await cp(join(contracts, 'src'), join(copy, 'src'), { recursive: true })
})

afterAll(() => rm(copy, { recursive: true, force: true }))

describe('the script that writes the v1 contracts', () => {
  it('finds the package as the script wrote it', () => {
    expect(run('--check')).toEqual({ status: 0, stderr: '' })
  })

  it.each([
    ['the name of an operation in operations.ts', 'createSite', 'partner.sites.test.name', '/sites/{siteId}/test-name', 'the name createSite', 'src/v1/operations.ts'],
    ['the ID of an operation in operations.ts', 'getTestId', 'partner.sites.index.percent.get', '/sites/{siteId}/test-id', 'the ID partner.sites.index.percent.get', 'src/v1/operations.ts'],
    ['the method and path of an operation in operations.ts', 'getTestPath', 'partner.sites.test.path', '/sites/{siteId}/index-percent', 'the method and path GET /sites/{}/index-percent', 'src/v1/operations.ts'],
    ['the name of another plain read', 'getCtrCurve', 'partner.sites.test.read', '/sites/{siteId}/test-read', 'the name getCtrCurve', 'src/v1/operations/ctr-curve.ts'],
    ['the name that the SDK gives to another operation', 'queryAnalyticsRows', 'partner.sites.test.alias', '/sites/{siteId}/test-alias', 'the name queryAnalyticsRows', 'src/v1/operations.ts'],
  ])('refuses a new read with %s, and names both places', async (_case, name, id, path, same, other) => {
    const before = await generatedIndex()
    await writeFile(operationFile('new-read'), read(name, id, path))
    for (const args of [[], ['--check']]) {
      const { status, stderr } = run(...args)
      expect(status).toBe(1)
      expect(stderr).toContain(same)
      expect(stderr).toContain('packages/contracts/src/v1/operations/new-read.ts')
      expect(stderr).toContain(`packages/contracts/${other}`)
    }
    // Nothing is written for an operation that cannot exist.
    expect(await generatedIndex()).toBe(before)
  })

  it.each([
    ['execute', 'the SDK client has a method with this name'],
    ['siteReads', 'the generated index exports this name'],
  ])('refuses the name %s, which the generated code needs', async (name, why) => {
    await writeFile(operationFile('new-read'), read(name, 'partner.sites.test.name', '/sites/{siteId}/test-name'))
    for (const args of [[], ['--check']]) {
      const { status, stderr } = run(...args)
      expect(status).toBe(1)
      expect(stderr).toContain(`the name ${name}`)
      expect(stderr).toContain(why)
      expect(stderr).toContain('packages/contracts/src/v1/operations/new-read.ts')
    }
  })

  it('writes the generated files again when they are gone', async () => {
    const files = ['src/v1/operations/index.generated.ts', 'src/v1/operations/types.generated.ts', 'src/v1/route-catalog.generated.ts', 'generated/openapi.partner.v1.json']
    for (const file of files)
      await rm(join(copy, file))
    expect(run()).toEqual({ status: 0, stderr: '' })
    for (const file of files)
      expect(await readFile(join(copy, file), 'utf8') === await readFile(join(contracts, file), 'utf8'), file).toBe(true)
  })

  it('finds a hidden read when the generated files already have it', async () => {
    await writeFile(operationFile('new-read'), read('createSite', 'partner.sites.test.name', '/sites/{siteId}/test-name'))
    const index = await generatedIndex()
    await writeFile(operationFile('index.generated'), index
      .replace('\nexport const siteReads = {\n', `import { createSite } from './new-read'\n\nexport const siteReads = {\n  createSite,\n`))
    const { status, stderr } = run('--check')
    expect(status).toBe(1)
    expect(stderr).toContain('the name createSite')
  })
})
