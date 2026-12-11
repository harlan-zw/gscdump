import { runCommand } from 'citty'
import { afterEach, expect, it, vi } from 'vitest'
import { reportCommand } from '../../src/commands/report'

const { response, warn } = vi.hoisted(() => ({ response: vi.fn(), warn: vi.fn() }))
vi.mock('../../src/auth-state', () => ({ resolveAuthentication: async () => ({ _tag: 'Hosted' }) }))
vi.mock('../../src/hosted-report', () => ({ runHostedReport: response }))
vi.mock('../../src/utils', async original => ({ ...await original<typeof import('../../src/utils')>(), logger: { warn } }))
afterEach(() => vi.restoreAllMocks())

it.each([false, true])('sanitizes terminal fields while preserving JSON: %s', async (json) => {
  const dirty = '\x1B[2Jbad\nvalue\x07'
  const data = {
    site: dirty,
    window: { start: dirty, end: dirty },
    sections: [{ id: dirty, title: dirty, findings: [{ entity: { value: dirty }, metrics: { [dirty]: dirty } }], truncated: { kept: dirty, total: dirty } }],
    meta: {},
  }
  response.mockResolvedValue(data)
  warn.mockClear()
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  await runCommand(reportCommand, { rawArgs: ['movers', ...json ? ['--json'] : []] })
  if (json) {
    expect(JSON.parse(log.mock.calls[0]![0])).toEqual(data)
    expect(warn).not.toHaveBeenCalled()
  }
  else {
    const output = [...log.mock.calls, ...warn.mock.calls].flat().join('\n')
    expect(output).not.toContain('\x1B')
    expect(output).not.toContain('\x07')
    expect(output).not.toContain('bad\nvalue')
    expect(output).toContain('bad value')
  }
})
