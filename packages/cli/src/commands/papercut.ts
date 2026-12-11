import type { ArgsDef, ParsedArgs } from 'citty'
import process from 'node:process'
import { confirm, isCancel } from '@clack/prompts'
import { defineCommand } from 'citty'
import { feedbackCommandMeta, papercutCommandMeta } from '../command-meta'
import { buildPapercutBody, resolvePapercutUrl, submitPapercut } from '../papercut'
import { useCliRuntime } from '../runtime'
import { commandLineError } from '../stop'
import { applyOutputMode, logger, OUTPUT_ARGS } from '../utils'

const papercutArgs = {
  'command': { type: 'string', description: 'The gscdump command that misbehaved, for example "report triage"' },
  'comment': { type: 'string', description: 'What you ran, what you expected, what happened, any workaround (sanitized)' },
  'agent': { type: 'string', description: 'Reporter name, for example "Claude Code" or a person\'s handle' },
  'intent': { type: 'string', description: 'bug (default) or improvement', default: 'bug' },
  'request-id': { type: 'string', description: 'Request ID returned by the failed operation' },
  'parent-request-id': { type: 'string', description: 'Request ID returned by the calling application' },
  'workflow-id': { type: 'string', description: 'Opaque task identifier without customer content' },
  'origin': { type: 'string', description: 'Application host, for example requestindexing.com' },
  'product': { type: 'string', description: 'Application identifier' },
  'surface': { type: 'string', description: 'cli, mcp, api, skill, or browser' },
  'operation': { type: 'string', description: 'Operation identifier' },
  'skill-digest': { type: 'string', description: 'SHA-256 digest of the skill artifact' },
  'skill-version': { type: 'string', description: 'Declared skill version' },
  'yes': { type: 'boolean', alias: 'y', default: false, description: 'Submit without confirmation' },
  ...OUTPUT_ARGS,
} as const satisfies ArgsDef

async function runPapercut(args: ParsedArgs<typeof papercutArgs>, helpCommand: string): Promise<void> {
  const { json } = applyOutputMode(args)
  const built = buildPapercutBody({
    command: args.command,
    comment: args.comment,
    agent: args.agent,
    intent: args.intent,
    requestId: args['request-id'],
    parentRequestId: args['parent-request-id'],
    workflowId: args['workflow-id'],
    origin: args.origin,
    product: args.product,
    surface: args.surface,
    operation: args.operation,
    skillDigest: args['skill-digest'],
    skillVersion: args['skill-version'],
  })
  if (built._tag === 'Err') {
    const detail = built.message.endsWith('.') ? built.message : `${built.message}.`
    throw commandLineError(`Invalid papercut: ${detail} Pass --command, --comment, and --agent. Read \`gscdump ${helpCommand} --help\` for limits.`)
  }

  if (!args.yes) {
    if (!process.stdin.isTTY || json)
      throw commandLineError('Pass --yes to submit without a prompt.')
    const ok = await confirm({ message: `Send this papercut about "${built.body.command}" to gscdump.com?` })
    if (isCancel(ok) || !ok) {
      logger.info('Papercut cancelled.')
      return
    }
  }

  const url = resolvePapercutUrl(useCliRuntime().environment)
  const result = await submitPapercut(built.body, { fetch: globalThis.fetch, url })
  if (result._tag === 'Err')
    throw new Error(result.message)

  if (json) {
    console.log(JSON.stringify(result.receipt))
    return
  }
  logger.success(`Papercut saved: ${result.receipt.id} (${result.receipt.status})`)
}

export const papercutCommand = defineCommand({
  meta: papercutCommandMeta,
  args: papercutArgs,
  run: ({ args }) => runPapercut(args, 'papercut'),
})

export const feedbackCommand = defineCommand({
  meta: feedbackCommandMeta,
  args: papercutArgs,
  subCommands: {
    submit: defineCommand({
      meta: { name: 'submit', description: 'Submit a CLI problem or improvement to gscdump.com (alias of papercut)' },
      args: papercutArgs,
      run: ({ args }) => runPapercut(args, 'feedback submit'),
    }),
  },
  run: ({ args }) => runPapercut(args, 'feedback'),
})
