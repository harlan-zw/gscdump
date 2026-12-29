import type { CliRuntime } from './runtime'
import os from 'node:os'
import process from 'node:process'
import { defineCommand, renderUsage, runCommand } from 'citty'
import { parseAuthMode } from './auth-state'
import { checkCliArgs } from './cli-args'
import { CLI_SUBCOMMANDS, resolveUsageTarget } from './command-registry'
import { applyProfileFromCli } from './commands/profile-selection'
import { resolveCliEnvironment } from './environment'
import { reportCliError } from './error-handler'
import { resolveOutputOptions, terminalOutputOptions } from './render/terminal'
import { createCliRuntime, runWithCliRuntime, useCliRuntime } from './runtime'
import { inspectSkillInstallation, SKILL_AGENTS } from './skill'
import { commandLineError } from './stop'
import { setNoColor, showSplash, VERSION, withConfiguredOutput } from './utils'

// Splash is purely cosmetic; suppress whenever it would corrupt machine output
// or be spammed across non-interactive runs.
function shouldShowSplash(rawArgs: string[]): boolean {
  if (!process.stdout.isTTY)
    return false
  // Data commands own their headings, including JSON and CSV formats.
  if (rawArgs[0] !== 'init' && rawArgs[0] !== 'auth')
    return false
  for (const flag of ['--json', '--quiet', '-q', '--version', '-v', '--help', '-h']) {
    if (rawArgs.includes(flag))
      return false
  }
  return true
}

/** The command line up to `--`. Text after it is data, such as a keyword that a caller copied, and never an option. */
function beforeData(rawArgs: readonly string[]): readonly string[] {
  const end = rawArgs.indexOf('--')
  return end < 0 ? rawArgs : rawArgs.slice(0, end)
}

/** `gscdump api <operation>` answers with JSON. Its list and `--schema` are text by default. */
function callsApi([command, ...rest]: readonly string[]): boolean {
  return command === 'api' && rest.some(arg => !arg.startsWith('-')) && !rest.includes('--schema')
}

/** The value of `--format` or `-f` in any spelling, or undefined. */
function formatFlag(rawArgs: readonly string[]): string | undefined {
  for (const [index, arg] of rawArgs.entries()) {
    if (arg === '--format' || arg === '-f')
      return rawArgs[index + 1]
    const inline = /^(?:--format=|-f=?)(.+)$/.exec(arg)
    if (inline)
      return inline[1]
  }
  return undefined
}

/**
 * The command line asks for JSON output: `--json`, `--format json`, a call of
 * `api`, or `query` / `sql` with no `--format`, since JSON is their default. The
 * command sets the final mode when it runs. This covers failures before that.
 */
export function asksForJson(commandLine: readonly string[]): boolean {
  const rawArgs = beforeData(commandLine)
  const format = formatFlag(rawArgs)
  return rawArgs.includes('--json') || format === 'json' || callsApi(rawArgs) || ((rawArgs[0] === 'query' || rawArgs[0] === 'sql') && format === undefined)
}

// Top-level args are scoped to subcommands in citty, so we hoist a few global
// flags (--config-dir, --profile, --no-color) by reading argv directly and
// stripping them before citty parses. Env vars provide the same controls.
function prepareCliArgs(input: readonly string[]): string[] {
  const rawArgs = [...input]
  const mode = pluckArgValue(rawArgs, '--mode')
  if (mode !== null && mode !== 'local' && mode !== 'hosted')
    throw commandLineError('Access mode must be local or hosted.')
  useCliRuntime().authModeOverride = parseAuthMode(mode ?? undefined)
  const env = resolveCliEnvironment()
  setNoColor(!terminalOutputOptions().color)

  const profile = pluckArgValue(rawArgs, '--profile', true)
  const configDir = pluckArgValue(rawArgs, '--config-dir') ?? env.configDir ?? null

  // Profiles live under ~/.config/gscdump/profiles/<name>; tokens.json and
  // config.json are isolated per profile, letting users juggle accounts.
  // The profile module owns the resolution: --profile flag > GSCDUMP_PROFILE
  // env > persisted active marker > root dir.
  applyProfileFromCli({ configDir, profile, envProfile: env.profile })

  // -v as an alias for --version (citty doesn't auto-add it).
  if (beforeData(rawArgs).includes('-v') && !beforeData(rawArgs).includes('--version')) {
    const i = rawArgs.indexOf('-v')
    rawArgs[i] = '--version'
  }
  return rawArgs
}

// Splice out `--flag value` pairs (and `--flag=value`) from argv so citty
// doesn't see them; returns the value or null.
function pluckArgValue(argv: string[], flag: string, allowQueryTiming = false): string | null {
  let value: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--')
      break
    if (a !== flag && !a.startsWith(`${flag}=`))
      continue
    const inline = a !== flag
    const next = inline ? a.slice(flag.length + 1) : argv[i + 1]
    if (!inline && allowQueryTiming && argv.includes('query') && argv.indexOf('query') < i
      && (next === undefined || next.startsWith('-'))) {
      continue
    }
    if (!next || (!inline && next.startsWith('-')))
      throw commandLineError(`${flag} requires a value. Use ${flag}=VALUE.`)
    value = next
    argv.splice(i, inline ? 1 : 2)
    i--
  }
  return value
}

export const main = defineCommand({
  meta: {
    name: 'gscdump',
    version: VERSION,
    description: 'Read Google Search Console and Bing Webmaster Tools data in Local or Hosted mode',
  },
  subCommands: CLI_SUBCOMMANDS,
  setup({ rawArgs }) {
    if (shouldShowSplash(rawArgs))
      showSplash()
  },
})

export interface RunCliOptions {
  rawArgs?: string[]
  environment?: Record<string, string | undefined>
  runtime?: CliRuntime
}

const HELP_FLAGS = new Set(['--help', '-h'])

function asksForHelp(rawArgs: readonly string[]): boolean {
  return beforeData(rawArgs).some(arg => HELP_FLAGS.has(arg))
}

async function runMainCommand(rawArgs: string[]): Promise<void> {
  if (asksForHelp(rawArgs)) {
    console.log(`${await renderUsage(...await resolveUsageTarget(main, rawArgs))}\n`)
    return
  }
  if (rawArgs.length === 1 && rawArgs[0] === '--version') {
    console.log(VERSION)
    return
  }
  await runCommand(main, { rawArgs })
}

/**
 * Watch stdout for one run. A command can print its JSON result and then fail,
 * as `inspect` does when a quota stops it. The shell then prints no `{ error }`,
 * so stdout stays one JSON document.
 */
function watchStdout(): { wrote: () => boolean, restore: () => void } {
  let wrote = false
  const write = process.stdout.write
  const log = console.log
  process.stdout.write = ((...args: Parameters<typeof write>) => {
    wrote = true
    return write.apply(process.stdout, args)
  }) as typeof write
  // Tests replace `console.log`, so it never reaches `process.stdout.write` there.
  console.log = (...args: unknown[]) => {
    wrote = true
    log(...args)
  }
  return {
    wrote: () => wrote,
    restore: () => {
      process.stdout.write = write
      console.log = log
    },
  }
}

function stderrColor(runtime: CliRuntime, rawArgs: readonly string[]): boolean {
  return resolveOutputOptions({
    isTTY: process.stderr.isTTY,
    environment: runtime.environment,
    noColor: rawArgs.includes('--no-color'),
  }).color
}

/**
 * Run one CLI invocation. Every failure ends here: the shell prints it once
 * and returns exit code 1. The caller owns `process.exit`.
 */
export async function runCli(opts: RunCliOptions = {}): Promise<number> {
  const input = opts.rawArgs ?? process.argv.slice(2)
  const runtime = opts.runtime ?? createCliRuntime({ environment: opts.environment, rawArgs: input })
  runtime.rawArgs = [...input]
  return runWithCliRuntime(runtime, async () => {
    let rawArgs = [...input]
    runtime.jsonOutput = false
    const stdout = watchStdout()
    try {
      // A failure before the command runs prints JSON when the command line asks for it.
      runtime.jsonOutput = asksForJson(input)
      rawArgs = prepareCliArgs(input)
      runtime.rawArgs = [...rawArgs]
      runtime.jsonOutput = asksForJson(rawArgs)
      const argumentError = await checkCliArgs(main, rawArgs)
      if (argumentError)
        throw commandLineError(argumentError)
      if (rawArgs[0] !== 'skill' && !asksForHelp(rawArgs) && !beforeData(rawArgs).includes('--version') && runtime.environment.GSCDUMP_NO_SKILL_CHECK !== '1') {
        const states = await Promise.all(SKILL_AGENTS.map(agent => inspectSkillInstallation({ agent, homeDirectory: os.homedir() })))
        for (const state of states) {
          if (state.state === 'stale')
            runtime.logger.warn(`The ${state.agent} skill differs from this CLI. Run gscdump skill install --agent ${state.agent}, then re-read SKILL.md.`)
          if (state.state === 'unavailable')
            runtime.logger.warn(`Could not check the ${state.agent} skill: ${state.message}`)
        }
      }
      await withConfiguredOutput(() => runMainCommand(rawArgs))
      return 0
    }
    catch (error) {
      await reportCliError(error, {
        color: stderrColor(runtime, rawArgs),
        json: runtime.jsonOutput && !stdout.wrote(),
        usage: async () => renderUsage(...await resolveUsageTarget(main, rawArgs)),
        // Loaded on demand: the auth module is heavy and only an auth failure needs it.
        authSources: async () => (await import('./auth')).formatAuthProvenance(),
      })
      return 1
    }
    finally {
      stdout.restore()
    }
  })
}

export { createCliRuntime }
export type { CliRuntime, CreateCliRuntimeOptions } from './runtime'
