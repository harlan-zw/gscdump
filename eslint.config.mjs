import { readdirSync } from 'node:fs'
import antfu from '@antfu/eslint-config'

const packageNames = new Set(readdirSync(new URL('packages/', import.meta.url)))

// Layer lint — encodes the package DAG declared in ARCHITECTURE.md.
// Edges allowed between sibling packages:
//   gscdump             → contracts (edge-compatible surface must stay node-free)
//   lakehouse           → no runtime siblings
//   engine              → gscdump, contracts, lakehouse
//   analysis            → gscdump, engine, engine-gsc-api
//   cloudflare          → gscdump, contracts, engine, engine-sqlite
//   cli                 → gscdump, engine, engine-gsc-api, analysis
function forbidSiblings(...siblings) {
  const unknown = siblings.filter(name => !packageNames.has(name))
  if (unknown.length > 0)
    throw new Error(`A layer rule names a package that does not exist: ${unknown.join(', ')}`)
  return {
    patterns: siblings.map(name => ({
      group: [`@gscdump/${name}`, `@gscdump/${name}/*`],
      message: `Layer violation: this package may not import from @gscdump/${name}. See ARCHITECTURE.md for the allowed DAG.`,
    })),
  }
}

// Every @gscdump/* sibling except the dependency-free `contracts` leaf, which
// core (gscdump) is allowed to depend on (it sits below core in the DAG).
const coreForbiddenSiblings = [
  'analysis',
  'cli',
  'cloudflare',
  'engine',
  'engine-duckdb-wasm',
  'engine-gsc-api',
  'engine-sqlite',
  'lakehouse',
  'sdk',
]

const preferGranularCoreSubpaths = {
  paths: [
    {
      name: '@gscdump/engine',
      importNames: ['Row', 'StorageEngine', 'TableName', 'TenantCtx', 'WriteCtx', 'ManifestEntry', 'Watermark'],
      message: 'Import storage contracts from @gscdump/engine/contracts.',
    },
    {
      name: '@gscdump/engine',
      importNames: ['SCHEMAS', 'allTables', 'currentSchemaVersion', 'dimensionToColumn', 'inferTable'],
      message: 'Import schema primitives from @gscdump/engine/schema.',
    },
    {
      name: '@gscdump/engine',
      importNames: ['enumeratePartitions', 'FILES_PLACEHOLDER', 'resolveToSQL', 'substituteNamedFiles'],
      message: 'Import query-planning primitives from @gscdump/engine/planner.',
    },
    {
      name: '@gscdump/engine',
      importNames: ['createRowAccumulator', 'toPath', 'toSumPosition', 'transformGscRow'],
      message: 'Import ingest helpers from @gscdump/engine/ingest.',
    },
    {
      name: '@gscdump/engine',
      importNames: ['bindLiterals', 'formatLiteral'],
      message: 'Import SQL literal helpers from @gscdump/engine/sql.',
    },
    {
      name: 'gscdump',
      importNames: ['DriverInspectResult', 'DriverQueryParams', 'DriverQueryResult', 'DriverQueryRow', 'DriverSite', 'DriverSitemap', 'DriverSiteWithSync'],
      message: 'Import driver contracts from gscdump/driver.',
    },
    {
      name: 'gscdump',
      importNames: ['encodeSiteId'],
      message: 'Import tenant helpers from gscdump/tenant.',
    },
    {
      name: 'gscdump',
      importNames: ['normalizeUrl'],
      message: 'Import URL normalization from gscdump/normalize.',
    },
  ],
  patterns: [
    {
      group: ['**/gscdump/src/**', '**/engine/src/**'],
      message: 'Import gscdump/engine internals through public subpath exports instead of reaching into packages/*/src.',
    },
  ],
}

export default antfu({
  type: 'lib',
  rules: {
    // Keep the existing layout when upgrading the config's formatting defaults.
    'antfu/reasonable-newline': 'off',
  },
  ignores: [
    'AGENTS.md',
    'docs/gsc-api-reference/**',
    'examples/browser-attach/analyzers.mjs',
    'examples/browser-http/bundle.mjs',
    'examples/browser-http/browser-entry.mjs',
    'examples/browser-http/proxy.mjs',
    'examples/browser-http/snapshot.mjs',
    'examples/browser-http/_snapshots/**',
    'examples/browser-http/_served/**',
  ],
}, {
  files: ['pnpm-workspace.yaml'],
  rules: {
    // Cloudflare's pool supports Vitest 4 while the other suites use Vitest 5.
    'pnpm/yaml-no-duplicate-catalog-item': ['error', { allow: ['vitest', '@vitest/browser-playwright'] }],
  },
}, {
  // Core runs in browsers and in workerd: no node:* builtins, and no sibling @gscdump/*
  // packages (would create a cycle). Only the @gscdump/contracts leaf is an allowed edge.
  // The build checks the other packages, and the other spellings of a builtin.
  files: ['packages/gscdump/src/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [
        { group: ['node:*'], message: 'Core must not import node:* builtins. Move Node-only code into @gscdump/engine adapters.' },
        ...forbidSiblings(...coreForbiddenSiblings).patterns,
      ],
    }],
  },
}, {
  files: ['packages/engine/src/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: preferGranularCoreSubpaths.paths,
      patterns: [
        ...forbidSiblings('cli', 'cloudflare', 'analysis', 'engine-duckdb-wasm', 'engine-gsc-api', 'engine-sqlite', 'sdk').patterns,
        ...preferGranularCoreSubpaths.patterns,
      ],
    }],
  },
}, {
  files: ['packages/analysis/src/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: preferGranularCoreSubpaths.paths,
      patterns: [
        ...forbidSiblings('cli', 'cloudflare', 'sdk').patterns,
        ...preferGranularCoreSubpaths.patterns,
      ],
    }],
  },
}, {
  files: ['packages/cli/src/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: preferGranularCoreSubpaths.paths,
      patterns: [
        ...forbidSiblings('cloudflare').patterns,
        ...preferGranularCoreSubpaths.patterns,
      ],
    }],
    // A failure must reach the shell, which prints `{ error }` under JSON output.
    // `process.exit(1)` skips it, so an agent reading stdout gets nothing.
    'no-restricted-syntax': ['error', {
      selector: 'CallExpression[callee.object.name="process"][callee.property.name="exit"][arguments.0.value=1]',
      message: 'Throw instead: commandLineError() for a bad command line, a stop for a known condition, or an Error. Exit 1 directly only after the command printed its result.',
    }],
  },
}, {
  files: ['packages/*/test/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', preferGranularCoreSubpaths],
  },
})
