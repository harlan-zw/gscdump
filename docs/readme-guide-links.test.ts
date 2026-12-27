import { access, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSON_SCHEMA, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const rootReadme = '../README.md'
const cliReadme = '../packages/cli/README.md'
const guideTrees = ['docs/gscdump-cli/', 'docs/gscdump-sdk/']

// Every file whose content can flip the guard's verdict must trigger the
// workflow that runs the guard, including on markdown-only changes.
const guardInputs = [
  'README.md',
  'packages/*/README.md',
  'packages/cli/README.md',
  'packages/sdk/README.md',
  'docs/readme-guide-links.test.ts',
  'docs/gscdump-cli/**',
  'docs/gscdump-sdk/**',
]

interface WorkflowJob {
  steps?: { run?: string }[]
}

interface Workflow {
  name?: string
  on?: Record<string, { paths?: string[] }> | null
  jobs?: Record<string, WorkflowJob>
}

function markdownLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map(match => match[1]!)
}

function relativeLinks(markdown: string, readmeUrl: URL | string) {
  return markdownLinks(markdown)
    .filter(href => !href.startsWith('http://') && !href.startsWith('https://') && !href.startsWith('#') && !href.startsWith('mailto:'))
    .map((href) => {
      const [filePath] = href.split('#')
      return { href, target: fileURLToPath(new URL(filePath!, readmeUrl)) }
    })
}

async function frontmatter(target: string) {
  const text = await readFile(target, 'utf8')
  const match = text.match(/^---\n([\s\S]*?)\n---/)
  return match?.[1] ?? ''
}

function coversPath(pattern: string, filePath: string) {
  if (pattern === filePath)
    return true
  if (pattern.endsWith('/**'))
    return filePath.startsWith(pattern.slice(0, -2))
  if (pattern.includes('*')) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]+')
    return new RegExp(`^${escaped}$`).test(filePath)
  }
  return false
}

async function collectDocsRouteMap(docsRoot: string): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  async function walk(dir: string, segments: string[]): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath, [...segments, entry.name.replace(/^\d+\./, '')])
      }
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        const stem = entry.name.replace(/\.md$/, '').replace(/^\d+\./, '')
        const routeSegments = stem === 'index' ? segments : [...segments, stem]
        map.set(`/${routeSegments.join('/')}`, fullPath)
      }
    }
  }
  await walk(docsRoot, [])
  return map
}

describe('rEADME link guard CI wiring', () => {
  it('runs the guard whenever an input file changes, for push and pull requests', async () => {
    const workflowsUrl = new URL('../.github/workflows/', import.meta.url)
    const files = (await readdir(workflowsUrl)).filter(file => file.endsWith('.yml') || file.endsWith('.yaml'))
    expect(files.length, 'no workflow definitions found under .github/workflows').toBeGreaterThan(0)
    let guardRuns = 0
    for (const file of files) {
      const workflow = load(await readFile(new URL(file, workflowsUrl), 'utf8'), { schema: JSON_SCHEMA }) as Workflow
      for (const [job] of Object.entries(workflow.jobs ?? {})) {
        const runsGuard = (workflow.jobs![job]!.steps ?? []).some(step => step.run?.includes('docs/readme-guide-links.test.ts'))
        if (!runsGuard)
          continue
        guardRuns++
        for (const event of ['push', 'pull_request'] as const) {
          const paths = workflow.on?.[event]?.paths
          expect(Array.isArray(paths), `${file} must declare ${event}.paths so markdown-only changes still run the guard`).toBe(true)
          for (const input of guardInputs) {
            expect(
              paths!.some(pattern => coversPath(pattern, input)),
              `${file} ${event}.paths must cover ${input} or the guard never runs when only that file changes`,
            ).toBe(true)
          }
        }
      }
    }
    expect(guardRuns, `no workflow job runs vitest on docs/readme-guide-links.test.ts; a markdown-only README edit merges unguarded`).toBeGreaterThan(0)
  })
})

describe('rEADME guide links', () => {
  it('resolves every relative markdown link in root README.md to an existing file', async () => {
    const readmeUrl = new URL(rootReadme, import.meta.url)
    const markdown = await readFile(readmeUrl, 'utf8')
    const links = relativeLinks(markdown, readmeUrl)
    expect(links.length, `no relative links found in ${rootReadme}`).toBeGreaterThan(0)
    for (const { href, target } of links) {
      await access(target).catch(() => {
        throw new Error(`${rootReadme} links ${href} but ${target} does not exist`)
      })
    }
  })

  it('does not link navigation:false guide stubs from root README.md', async () => {
    const readmeUrl = new URL(rootReadme, import.meta.url)
    const markdown = await readFile(readmeUrl, 'utf8')
    const links = relativeLinks(markdown, readmeUrl)
      .filter(({ target }) => guideTrees.some(tree => target.includes(`/${tree}`)))
    expect(links.length, `no relative ${guideTrees.join(' / ')} links found in ${rootReadme}`).toBeGreaterThan(0)
    for (const { href, target } of links) {
      const meta = await frontmatter(target)
      expect(meta, `${rootReadme} links ${href}, a guide stub that only says the guide moved`).not.toMatch(/navigation:\s*false/)
    }
  })

  it('uses absolute links in all published package READMEs', async () => {
    const packagesUrl = new URL('../packages/', import.meta.url)
    const dirs = (await readdir(packagesUrl, { withFileTypes: true })).filter(entry => entry.isDirectory())
    for (const dir of dirs) {
      const readmeUrl = new URL(`../packages/${dir.name}/README.md`, import.meta.url)
      const markdown = await readFile(readmeUrl, 'utf8').catch(() => null)
      if (!markdown)
        continue
      const broken = relativeLinks(markdown, readmeUrl).map(link => link.href)
      expect(broken, `packages/${dir.name}/README.md has relative links that break on npm`).toEqual([])
    }
  })

  it('resolves gscdump.com guide links in packages/cli/README.md to real non-stub docs', async () => {
    const docsRoot = fileURLToPath(new URL('.', import.meta.url))
    const routeMap = await collectDocsRouteMap(docsRoot)
    const markdown = await readFile(new URL(cliReadme, import.meta.url), 'utf8')
    const docUrls = markdownLinks(markdown)
      .filter(href => href.startsWith('https://gscdump.com/gscdump-cli') || href.startsWith('https://gscdump.com/gscdump-sdk'))
    expect(docUrls.length, `no gscdump.com doc links found in ${cliReadme}`).toBeGreaterThan(0)
    for (const href of docUrls) {
      const pathname = new URL(href).pathname.replace(/\/+$/, '')
      const target = routeMap.get(pathname)
      expect(target, `${cliReadme} links ${href} which does not match a file in docs/`).toBeDefined()
      const meta = await frontmatter(target!)
      expect(meta, `${cliReadme} links ${href}, a guide stub that only says the guide moved`).not.toMatch(/navigation:\s*false/)
    }
  })
})
