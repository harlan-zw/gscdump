import { join } from 'node:path'
import process from 'node:process'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// The resolved config of the repository, so a glob that matches nothing fails here.
const eslint = new ESLint({ cwd: process.cwd() })

async function restricted(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(process.cwd(), filePath) })
  return result!.messages.filter(({ ruleId }) => ruleId?.startsWith('no-restricted-')).map(({ message }) => message)
}

describe('layer lint', () => {
  it.each([
    ['a Node built-in in the client of gscdump', 'packages/gscdump/src/core/canary.ts', 'import \'node:fs\''],
    ['a Node built-in in a file that the client imports', 'packages/gscdump/src/api/canary.ts', 'import \'node:fs\''],
    ['a Node built-in in the Bing client', 'packages/gscdump/src/bing/canary.ts', 'import \'node:fs\''],
    ['a Node built-in in a root file of gscdump', 'packages/gscdump/src/indexnow.ts', 'import \'node:fs\''],
    ['the engine in gscdump', 'packages/gscdump/src/api/canary.ts', 'import \'@gscdump/engine\''],
    ['a layer above the engine', 'packages/engine/src/canary.ts', 'import \'@gscdump/cloudflare\''],
    ['a layer above analysis', 'packages/analysis/src/canary.ts', 'import \'@gscdump/sdk/v1\''],
    ['the Workers package in the CLI', 'packages/cli/src/canary.ts', 'import \'@gscdump/cloudflare\''],
    ['the source of another package', 'packages/engine/src/canary.ts', 'import \'../../gscdump/src/query\''],
    ['a storage contract from the engine root', 'packages/cli/test/canary.test.ts', 'import type { Row } from \'@gscdump/engine\'\n\nexport type A = Row'],
    ['an exit that hides the failure', 'packages/cli/src/canary.ts', 'import process from \'node:process\'\n\nprocess.exit(1)'],
  ])('refuses %s', async (_, filePath, code) => {
    expect(await restricted(filePath, `${code}\n`)).not.toEqual([])
  }, 120_000)

  it.each([
    ['contracts in gscdump', 'packages/gscdump/src/api/canary.ts', 'import \'@gscdump/contracts\''],
    ['a Node built-in in a Node adapter', 'packages/engine/src/adapters/canary.ts', 'import \'node:fs\''],
  ])('allows %s', async (_, filePath, code) => {
    expect(await restricted(filePath, `${code}\n`)).toEqual([])
  }, 120_000)
})
