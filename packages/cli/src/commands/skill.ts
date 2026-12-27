import os from 'node:os'
import process from 'node:process'
import { defineCommand } from 'citty'
import { skillCommandMeta } from '../command-meta'
import { inspectSkillInstallation, installSkill, SKILL_AGENTS, SKILL_NAME } from '../skill'
import { applyOutputMode, displayPath, logger, OUTPUT_ARGS } from '../utils'

function formatSkillAgents(): string {
  return `${SKILL_AGENTS.slice(0, -1).join(', ')}, or ${SKILL_AGENTS.at(-1)}`
}

const installCommand = defineCommand({
  meta: {
    name: 'install',
    description: `Copy the ${SKILL_NAME} skill into an agent skill directory`,
  },
  args: {
    agent: { type: 'string', description: `Agent skill directory: ${formatSkillAgents()} (default claude)`, default: 'claude' },
    target: { type: 'string', description: 'Write into this directory instead of the agent home directory' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const agent = SKILL_AGENTS.find(name => name === args.agent)
    if (!agent) {
      logger.error(`Unknown agent "${args.agent}". Use ${formatSkillAgents()}.`)
      process.exit(2)
    }
    const result = await installSkill({ agent, homeDirectory: os.homedir(), target: args.target })
    if (result._tag === 'Err')
      throw new Error(result.message)
    if (json) {
      console.log(JSON.stringify(result.installation))
      return
    }
    logger.success(`Installed the ${SKILL_NAME} skill for ${agent} at ${displayPath(result.installation.destination)}`)
    logger.info('Read its SKILL.md before running other commands.')
  },
})

export const skillCommand = defineCommand({
  meta: skillCommandMeta,
  subCommands: {
    install: installCommand,
    status: defineCommand({
      meta: { name: 'status', description: 'Compare installed skill content with the packaged artifact' },
      args: { agent: { type: 'string', default: 'claude', description: `Agent skill directory: ${formatSkillAgents()}` }, target: { type: 'string', description: 'Inspect this directory instead of the agent home directory' }, ...OUTPUT_ARGS },
      async run({ args }) {
        applyOutputMode(args)
        const agent = SKILL_AGENTS.find(name => name === args.agent)
        if (!agent)
          throw new Error(`Unknown agent "${args.agent}". Use ${formatSkillAgents()}.`)
        const result = await inspectSkillInstallation({ agent, homeDirectory: os.homedir(), target: args.target })
        console.log(JSON.stringify(result))
      },
    }),
  },
})
