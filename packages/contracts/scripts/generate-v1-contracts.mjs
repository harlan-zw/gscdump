// Writes what follows from the operation definitions:
//
//   src/v1/operations/index.generated.ts  every plain read in src/v1/operations/
//   src/v1/operations/types.generated.ts  the types that those files export
//   src/v1/route-catalog.generated.ts     every route and SDK method name, without Zod
//   generated/*.json                      the OpenAPI and AsyncAPI documents
//
//   pnpm generate:v1-contracts            write them
//   pnpm check:v1-contracts               fail when one is out of date
//
// Both fail when two operations have the same name, ID, or method and path.
// It reads the source, so it needs no build.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const root = fileURLToPath(new URL('../', import.meta.url))
const check = process.argv.includes('--check')
const stale = []

async function emit(path, content) {
  const file = join(root, path)
  if (await readFile(file, 'utf8').catch(() => null) === content)
    return
  if (check) {
    stale.push(path)
    return
  }
  await writeFile(file, content, 'utf8')
  process.stdout.write(`Wrote ${relative(process.cwd(), file)}\n`)
}

// These five have another name in the SDK than in the protocol.
const SDK_NAMES = {
  queryRows: 'queryAnalyticsRows',
  queryReport: 'queryAnalyticsReport',
  queryReportDetail: 'queryAnalyticsReportDetail',
  getStreamHead: 'getRealtimeStreamHead',
  createTicket: 'createRealtimeTicket',
}

// The generated code has these names already.
const TAKEN = {
  execute: 'the SDK client has a method with this name',
  siteReads: 'the generated index exports this name',
}

const HEADER = '// Written by scripts/generate-v1-contracts.mjs. Do not edit it by hand.\n'

async function readOperationFiles() {
  const directory = join(root, 'src/v1/operations')
  const files = (await readdir(directory)).filter(file => file.endsWith('.ts') && !file.endsWith('.generated.ts'))
  const reads = await Promise.all(files.map(async (file) => {
    const source = await readFile(join(directory, file), 'utf8')
    const names = [...source.matchAll(/^export const (\w+) = defineSiteRead\(/gm)].map(match => match[1])
    if (names.length !== 1)
      throw new Error(`src/v1/operations/${file} must export one defineSiteRead, and it has ${names.length}.`)
    const types = [...source.matchAll(/^export (?:type|interface) (\w+)/gm)].map(match => match[1]).sort()
    return { from: `./${file.slice(0, -'.ts'.length)}`, name: names[0], types }
  }))
  // The order of the lint rule, so nobody has to fix the file afterwards.
  return reads.sort((a, b) => a.from.localeCompare(b.from, 'en', { numeric: true }))
}

function readsIndex(reads) {
  return `${HEADER}
${reads.map(({ from, name }) => `import { ${name} } from '${from}'\n`).join('')}
export const siteReads = {
${reads.map(({ name }) => `  ${name},\n`).sort().join('')}}
`
}

/** Apart from the index, because `v1/http` exports the types and not the reads. */
function readTypes(reads) {
  return `${HEADER}
${reads.filter(({ types }) => types.length).map(({ from, types }) => `export type { ${types.join(', ')} } from '${from}'\n`).join('')}`
}

/** Runs the source modules without a build. */
async function loadSource(entry, plugins = []) {
  const directory = await mkdtemp(join(tmpdir(), 'gscdump-contracts-'))
  try {
    const file = join(directory, 'contracts.mjs')
    const bundle = await rolldown({ cwd: root, input: entry, platform: 'node', logLevel: 'silent', plugins })
    await bundle.write({ file, format: 'esm', codeSplitting: false })
    await bundle.close()
    return await import(pathToFileURL(file).href)
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Every operation, with the file that defines it. `operations.ts` spreads the
 * reads among its own operations. A read whose name is also there is lost in
 * that spread, without an error. So here the reads are not enumerable: the
 * spread takes none, and both lists stay whole.
 */
async function loadDefinitions(reads) {
  const entry = 'virtual:v1-definitions'
  const index = join(root, 'src/v1/operations/index.generated.ts')
  const modules = {
    [entry]: `export { createGscdumpV1Protocol } from ${JSON.stringify(join(root, 'src/v1/operations.ts'))}
export { definedReads } from ${JSON.stringify(index)}`,
    [index]: `${reads.map(({ from, name }, at) => `import { ${name} as read${at} } from '${from}'\n`).join('')}
export const definedReads = [${reads.map((_, at) => `read${at}`).join(', ')}]
export const siteReads = {}
${reads.map(({ name }, at) => `Object.defineProperty(siteReads, '${name}', { value: read${at}, configurable: true })\n`).join('')}`,
  }
  const { createGscdumpV1Protocol, definedReads } = await loadSource(entry, [{
    name: 'v1-definitions',
    // The index can be missing: this script writes it.
    resolveId: id => id in modules ? id : id === './operations/index.generated' ? index : null,
    load: id => modules[id] ?? null,
  }])
  const others = Object.values(createGscdumpV1Protocol().surfaces).flatMap(surface => Object.entries(surface.operations))
  return [
    ...reads.map(({ from, name }, at) => ({ file: `operations/${from.slice(2)}.ts`, name, operation: definedReads[at] })),
    ...others.map(([name, operation]) => ({ file: 'operations.ts', name, operation })),
  ].map(({ file, name, operation: { id, method, path } }) => ({ file, name: SDK_NAMES[name] ?? name, id, method, path }))
}

/** What two operations have in common and must not, each with the files that define them. */
function collisions(operations) {
  const mustDiffer = [
    ({ name }) => `the name ${name}`,
    ({ id }) => `the ID ${id}`,
    // Each surface has a base path of its own.
    ({ id, method, path }) => `the method and path ${method} ${path.replaceAll(/\{\w+\}/g, '{}')} of the ${id.split('.')[0]} surface`,
  ]
  const places = owners => owners.map(({ file, id }) => `  packages/contracts/src/v1/${file} (${id})\n`).join('')
  return [
    ...operations.filter(({ name }) => Object.hasOwn(TAKEN, name))
      .map(operation => `An operation cannot have the name ${operation.name}, because ${TAKEN[operation.name]}:\n${places([operation])}`),
    ...mustDiffer.flatMap(describe => [...Map.groupBy(operations, describe)])
      .filter(([, owners]) => owners.length > 1)
      .map(([what, owners]) => `More than one operation has ${what}:\n${places(owners)}`),
  ]
}

function routeCatalog(surfaces) {
  const operations = Object.values(surfaces)
    .flatMap(surface => Object.entries(surface.operations).map(([key, operation]) => ({ surface: surface.name, key, ...operation })))
    .sort((a, b) => a.id < b.id ? -1 : 1)
  return `${HEADER}
/** Every hosted v1 operation by its ID. Types and paths need no more, so Zod stays out. */
export const OPERATION_ROUTES = {
${operations.map(({ id, surface, method, path }) => `  '${id}': { surface: '${surface}', method: '${method}', template: '${path}' },\n`).join('')}} as const

/** The operation behind each method of the SDK client. */
export const GSCDUMP_V1_SDK_METHODS = {
${operations.map(({ id, key }) => `  ${SDK_NAMES[key] ?? key}: '${id}',\n`).sort().join('')}} as const
`
}

const reads = await readOperationFiles()
const refused = collisions(await loadDefinitions(reads))
if (refused.length) {
  process.stderr.write(`${refused.join('')}Change the new operation. Nothing was written.\n`)
  process.exit(1)
}
await emit('src/v1/operations/index.generated.ts', readsIndex(reads))
await emit('src/v1/operations/types.generated.ts', readTypes(reads))
const { createGscdumpV1Protocol } = await loadSource('src/v1/operations.ts')
await emit('src/v1/route-catalog.generated.ts', routeCatalog(createGscdumpV1Protocol().surfaces))
const { createGscdumpV1Documents, serializeContractDocument } = await loadSource('src/v1/documents.ts')
await mkdir(join(root, 'generated'), { recursive: true })
for (const [filename, document] of Object.entries(createGscdumpV1Documents()))
  await emit(`generated/${filename}`, serializeContractDocument(document))

if (stale.length) {
  process.stderr.write(`Out of date:\n${stale.map(path => `  packages/contracts/${path}\n`).join('')}Run pnpm --filter @gscdump/contracts generate:v1-contracts.\n`)
  process.exitCode = 1
}
