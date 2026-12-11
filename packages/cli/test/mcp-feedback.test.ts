import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMcpServer } from '../src/commands/mcp'
import { createCliRuntime } from '../src/runtime'
import { VERSION } from '../src/utils'

function text(result: CallToolResult): string {
  const item = result.content.find(entry => entry.type === 'text')
  return item?.type === 'text' ? item.text : ''
}

describe('gscdump mcp submit-feedback', () => {
  let configDir: string
  let client: Client
  let fetchMock: ReturnType<typeof vi.fn>

  async function connect(
    handler: (url: string, init: RequestInit) => Response | Promise<Response> = () => Response.json({ id: 'fb_99', status: 'new' }),
    environment: Record<string, string> = {},
    options: { allowWrites?: boolean } = {},
  ): Promise<void> {
    fetchMock = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input instanceof Request ? input.url : input)
      return handler(url, init)
    })
    vi.stubGlobal('fetch', fetchMock)
    const runtime = createCliRuntime({ configDir, environment, rawArgs: ['mcp'] })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await startMcpServer(serverTransport, runtime, options)
    client = new Client({ name: 'feedback-test', version: '1.0.0' })
    await client.connect(clientTransport)
  }

  beforeEach(async () => {
    configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-mcp-feedback-'))
    await fs.writeFile(path.join(configDir, 'config.json'), JSON.stringify({ dataDir: path.join(configDir, 'data') }))
  })

  afterEach(async () => {
    await client?.close()
    vi.unstubAllGlobals()
    await fs.rm(configDir, { recursive: true, force: true })
  })

  it('registers submit-feedback in default read-only mode with the remote parameter contract', async () => {
    await connect()

    const { tools } = await client.listTools()
    const tool = tools.find(entry => entry.name === 'submit-feedback')

    expect(tool).toBeDefined()
    expect(tool?.inputSchema.required).toEqual(expect.arrayContaining(['operation', 'comment', 'agent']))
    expect(tool?.inputSchema.required).toHaveLength(3)
    expect(tool?.inputSchema.properties).toMatchObject({
      operation: { type: 'string' },
      comment: { type: 'string' },
      agent: { type: 'string' },
      intent: { enum: ['bug', 'improvement'], default: 'bug' },
      requestId: { type: 'string' },
      parentRequestId: { type: 'string' },
      workflowId: { type: 'string' },
      origin: { type: 'string' },
      product: { type: 'string' },
      surface: { enum: ['cli', 'mcp', 'api', 'skill', 'browser'] },
      skillDigest: { type: 'string' },
      skillVersion: { type: 'string' },
    })
  })

  it('submits sanitized feedback to GSCDUMP_API_ROOT without requiring Google or Hosted credentials', async () => {
    await connect(undefined, { GSCDUMP_API_ROOT: 'https://staging.gscdump.com/api/' })

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: {
        operation: 'run-report',
        comment: 'Expected movers findings. Received empty array. Authorization: Bearer secret-token',
        agent: 'Claude Code',
        intent: 'improvement',
        requestId: 'req_123',
        parentRequestId: 'parent_456',
        workflowId: 'wf_789',
        origin: 'example.com',
        product: 'gscdump',
        skillDigest: 'a'.repeat(64),
        skillVersion: '8.3.0',
      },
    }) as CallToolResult

    expect(result.isError, text(result)).not.toBe(true)
    expect(JSON.parse(text(result))).toEqual({ id: 'fb_99', status: 'new' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://staging.gscdump.com/api/cli/papercuts')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      'accept': 'application/json',
      'x-cli-version': VERSION,
      'user-agent': `gscdump-cli/${VERSION}`,
    })
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(payload).toMatchObject({
      command: 'run-report',
      operation: 'run-report',
      agent: 'Claude Code',
      intent: 'improvement',
      surface: 'mcp',
      requestId: 'req_123',
      parentRequestId: 'parent_456',
      workflowId: 'wf_789',
      origin: 'example.com',
      product: 'gscdump',
      skillDigest: 'a'.repeat(64),
      skillVersion: '8.3.0',
      cliVersion: VERSION,
      node: process.versions.node,
      platform: process.platform,
    })
    expect(payload.comment).not.toContain('secret-token')
    expect(payload.comment).toContain('[redacted]')
  })

  it('defaults to gscdump.com and intent bug, and preserves an explicit surface', async () => {
    await connect()

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: {
        operation: 'query',
        comment: 'Expected date filter hint in tool description.',
        agent: 'Codex',
        surface: 'skill',
      },
    }) as CallToolResult

    expect(result.isError, text(result)).not.toBe(true)
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://gscdump.com/api/cli/papercuts')
    expect(JSON.parse(String(init.body))).toMatchObject({
      command: 'query',
      operation: 'query',
      intent: 'bug',
      surface: 'skill',
    })
  })

  it('submits anonymously without leaking Hosted credentials when GSCDUMP_API_KEY is set', async () => {
    await connect(undefined, { GSCDUMP_API_KEY: 'gsd_user_secret_key' })

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: {
        operation: 'list-sites',
        comment: 'Local MCP directed me to hosted MCP as expected.',
        agent: 'Codex',
      },
    }) as CallToolResult

    expect(result.isError, text(result)).not.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = new Headers(fetchMock.mock.calls[0]![1]?.headers)
    expect(headers.get('authorization')).toBeNull()
    expect(headers.get('x-api-key')).toBeNull()
    expect(headers.get('x-cli-session')).toBeNull()
  })

  it.each([
    ['missing required fields', { operation: 'query' }, /comment|agent|required/i],
    ['newline in operation', { operation: 'query\nforged', comment: 'Expected x.', agent: 'Codex' }, /single line/i],
    ['URL in operation', { operation: 'https://private.example.com/admin', comment: 'Expected x.', agent: 'Codex' }, /credentials, URLs, or email/i],
    ['email in agent', { operation: 'query', comment: 'Expected x.', agent: 'user@example.com' }, /credentials, URLs, or email/i],
    ['invalid intent', { operation: 'query', comment: 'Expected x.', agent: 'Codex', intent: 'praise' }, /intent|bug|improvement/i],
    ['invalid skillDigest', { operation: 'query', comment: 'Expected x.', agent: 'Codex', skillDigest: 'not-a-sha' }, /skillDigest|string/i],
  ])('rejects %s before making any network request', async (_label, args, expectedMessage) => {
    await connect()

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: args,
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(expectedMessage)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns an actionable MCP error on 429 rate limit without retrying', async () => {
    await connect(() => new Response(null, { status: 429, headers: { 'retry-after': '900' } }))

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: { operation: 'query', comment: 'Expected x.', agent: 'Codex' },
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(text(result)).toContain('900s')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns an actionable MCP error on 400 validation rejection', async () => {
    await connect(() => new Response('comment: too long', { status: 400 }))

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: { operation: 'query', comment: 'Expected x.', agent: 'Codex' },
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(text(result)).toContain('comment: too long')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns an MCP error on 500 and network failure without retrying', async () => {
    await connect(() => new Response(null, { status: 500 }))
    const serverError = await client.callTool({
      name: 'submit-feedback',
      arguments: { operation: 'query', comment: 'Expected x.', agent: 'Codex' },
    }) as CallToolResult
    expect(serverError.isError).toBe(true)
    expect(text(serverError)).toContain('500')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await client.close()
    await connect(() => Promise.reject(new Error('ECONNREFUSED')))
    const networkError = await client.callTool({
      name: 'submit-feedback',
      arguments: { operation: 'query', comment: 'Expected x.', agent: 'Codex' },
    }) as CallToolResult
    expect(networkError.isError).toBe(true)
    expect(text(networkError)).toContain('ECONNREFUSED')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns an MCP error when the endpoint answers 200 without a receipt id', async () => {
    await connect(() => Response.json({ ok: true }))

    const result = await client.callTool({
      name: 'submit-feedback',
      arguments: { operation: 'query', comment: 'Expected x.', agent: 'Codex' },
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(text(result)).toContain('without a papercut id')
  })
})
