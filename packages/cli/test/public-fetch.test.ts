import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { createPublicFetch } from '../src/public-fetch'

const network = vi.hoisted(() => ({ lookup: vi.fn(), connections: [] as Array<{ hostname: string, address: string }> }))
vi.mock('node:dns/promises', () => ({ lookup: network.lookup }))
vi.mock('node:http', () => ({
  request: (url: URL, options: any, respond: (response: unknown) => void) => {
    const request = new EventEmitter()
    return Object.assign(request, {
      end: () => options.lookup(url.hostname, {}, (error: unknown, address: string) => {
        if (error)
          return request.emit('error', error)
        network.connections.push({ hostname: url.hostname, address })
        respond(Object.assign(Readable.from([new TextEncoder().encode('fixture')]), { statusCode: 200, headers: {} }))
      }),
    })
  },
}))

it('pins the socket to the checked DNS answer and preserves the hostname', async () => {
  network.lookup.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }])
    .mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
  const response = await createPublicFetch()('http://example.com/sitemap.xml')
  expect(await response.text()).toBe('fixture')
  expect(network.connections).toEqual([{ hostname: 'example.com', address: '8.8.8.8' }])
  expect(network.lookup).toHaveBeenCalledTimes(1)
})
