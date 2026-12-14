import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { AuthError } from '../auth'
import type { McpServer } from '../mcp/server'
import type { CliRuntime } from '../runtime'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { defineCommand } from 'citty'
import { probeAuth } from '../auth'
import { mcpCommandMeta } from '../command-meta'
import { createCommandContext } from '../context'
import { createGscMcpServer } from '../mcp/server'
import { runWithCliRuntime, useCliRuntime } from '../runtime'
import { VERSION } from '../utils'

export const MCP_NO_AUTH_MESSAGE = [
  'gscdump has no Google credentials. The CLI MCP server runs in Local mode with your own Google credentials.',
  'Recommended: set GSC_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS to a service-account key file.',
  'Or set GSC_CLIENT_ID, GSC_CLIENT_SECRET, and GSC_REFRESH_TOKEN, or run `gscdump auth login --mode local` in a terminal.',
  'If you set environment variables, set them in the MCP server configuration and restart the MCP client.',
  'For Hosted mode, connect your MCP client to https://gscdump.com/mcp instead.',
  'If the gscdump command is missing, run `npm install -g @gscdump/cli`.',
].join(' ')

/** The CLI MCP server calls Google, so Hosted mode points to the gscdump.com MCP server. */
export const MCP_HOSTED_MESSAGE = [
  'The CLI MCP server calls Google, so it needs Local mode.',
  'For Hosted mode, connect your MCP client to https://gscdump.com/mcp.',
  'If you want Local mode, run `gscdump auth login --mode local` in a terminal, then restart the MCP client.',
].join(' ')

// One retry per Google call. The CLI default retries a quota 403 after 5s,
// 15s and 45s. Those 65s exceed the 60s request timeout of most MCP clients,
// so the agent saw a timeout instead of the quota message.
const MCP_RETRIES = 1

/**
 * Start the MCP server on `transport`. Every request runs in `runtime`, so
 * tools read the config dir and profile of this invocation. Transport events
 * (stdin data) arrive outside the async context that started the server.
 */
export async function startMcpServer(transport: Transport, runtime: CliRuntime = useCliRuntime(), options: { allowWrites?: boolean } = {}): Promise<McpServer> {
  const server = createGscMcpServer({
    name: 'gscdump',
    version: VERSION,
    allowWrites: options.allowWrites === true,
    getStore: async () => (await createCommandContext({ needsStore: true })).store!,
    getContext: async () => {
      const probe = await probeAuth()
      if (probe === 'hosted')
        throw new Error(MCP_HOSTED_MESSAGE)
      if (probe === 'none')
        throw new Error(MCP_NO_AUTH_MESSAGE)
      const ctx = await createCommandContext({ needsAuth: true, fetchOptions: { retry: MCP_RETRIES } })
        .catch((error: unknown) => {
          // A wrong key type blocks every credential, so add the setup advice to its diagnostic.
          if ((error as { authError?: AuthError }).authError?.kind === 'not-service-account')
            throw new Error(`${(error as Error).message}. ${MCP_NO_AUTH_MESSAGE}`)
          throw error
        })
      return { auth: ctx.auth, client: ctx.client! }
    },
  })
  await server.connect(transport)
  const handle = transport.onmessage
  if (handle)
    transport.onmessage = (message, extra) => runWithCliRuntime(runtime, () => handle(message, extra))
  return server
}

/**
 * Read `--allow-writes` from the raw arguments, not the parser. The parser
 * treats `--allow-writes false` as the flag plus a stray argument, reads
 * `--allow-writes=0` as true, and keeps true when kebab and camel spellings
 * disagree. Each would enable writes, so `mcp` refuses stray arguments, any
 * inline value other than `true` or `false`, and any mix of on and off.
 */
function resolveAllowWrites(args: { _?: unknown[] }, rawArgs: string[]): boolean {
  if ((args._ ?? []).length > 0)
    throw new Error(`gscdump mcp takes no arguments. Remove ${JSON.stringify(String(args._![0]))}, or use --allow-writes or --no-allow-writes.`)
  const values = new Set<boolean>()
  for (const arg of rawArgs) {
    if (arg === '--')
      break
    const match = /^--(no-)?([^=]+)(=.*)?$/.exec(arg)
    if (match?.[2]?.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`) !== 'allow-writes')
      continue
    const [, negated, , inline] = match
    if (inline !== undefined && (negated || (inline !== '=true' && inline !== '=false')))
      throw new Error(`gscdump mcp accepts --allow-writes, --allow-writes=true, --allow-writes=false, or --no-allow-writes. It got ${JSON.stringify(arg)}.`)
    values.add(!negated && inline !== '=false')
  }
  if (values.size > 1)
    throw new Error('gscdump mcp got both an --allow-writes and a --no-allow-writes setting. Pass one.')
  return values.has(true)
}

export const mcpCommand = defineCommand({
  meta: mcpCommandMeta,
  args: {
    'allow-writes': {
      type: 'boolean',
      default: false,
      description: 'Register tools that add, delete, or verify Sites, submit or delete Sitemaps, and send Indexing API notifications',
    },
  },
  async run({ args, rawArgs }) {
    await startMcpServer(new StdioServerTransport(), useCliRuntime(), { allowWrites: resolveAllowWrites(args, rawArgs) })
  },
})
