import type { ConsolaInstance } from 'consola'
import type { SiteNote, SyncedDays } from './hosted-query'
import { AsyncLocalStorage } from 'node:async_hooks'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createConsola } from 'consola'

export type CliEnvironmentSource = Record<string, string | undefined>

export interface CliRuntime {
  authModeOverride?: 'local' | 'hosted'
  activeProfileOverride: string | null
  colorEnabled: boolean
  configDir: string
  configDirOverridden: boolean
  environment: CliEnvironmentSource
  /** The command writes JSON to stdout. A stop then prints its JSON form there too. */
  jsonOutput: boolean
  logger: ConsolaInstance
  quiet: boolean
  rawArgs: string[]
  /** Set when a hosted Site is resolved. A refused read answers without the Site, so its cause waits here. */
  hostedSite?: { note: SiteNote | null, synced: SyncedDays | null }
}

export interface CreateCliRuntimeOptions {
  configDir?: string
  environment?: CliEnvironmentSource
  rawArgs?: readonly string[]
  stderr?: NodeJS.WriteStream
}

let runtimeStorage: AsyncLocalStorage<CliRuntime> | undefined
let fallbackRuntime: CliRuntime | undefined

function getRuntimeStorage(): AsyncLocalStorage<CliRuntime> {
  runtimeStorage ??= new AsyncLocalStorage<CliRuntime>()
  return runtimeStorage
}

export function createCliRuntime(opts: CreateCliRuntimeOptions = {}): CliRuntime {
  const stderr = opts.stderr ?? process.stderr
  const baseLogger = createConsola({ stdout: stderr, stderr })
  return {
    activeProfileOverride: null,
    colorEnabled: true,
    configDir: opts.configDir ?? path.join(os.homedir(), '.config', 'gscdump'),
    configDirOverridden: false,
    environment: opts.environment ?? process.env,
    jsonOutput: false,
    logger: baseLogger.withTag('gscdump'),
    quiet: false,
    rawArgs: [...(opts.rawArgs ?? process.argv.slice(2))],
  }
}

export function useCliRuntime(): CliRuntime {
  const active = getRuntimeStorage().getStore()
  if (active)
    return active
  fallbackRuntime ??= createCliRuntime()
  return fallbackRuntime
}

export function runWithCliRuntime<T>(runtime: CliRuntime, run: () => T): T {
  return getRuntimeStorage().run(runtime, run)
}
