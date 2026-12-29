import type { LocalStore } from '../../local-store'
import type { OpenToolInput } from '../types'
import { fittedOpenText, openTargets } from '@gscdump/sdk/open'
import { createLocalOpenAdapter } from '../../open-local'

export interface McpOpenResult {
  isError: boolean
  text: string
}

export async function runOpenHandler(
  input: OpenToolInput,
  getStore: () => Promise<LocalStore> | LocalStore,
): Promise<McpOpenResult> {
  const store = await getStore()
  const adapter = createLocalOpenAdapter({ store })
  const opened = await openTargets(adapter, {
    targets: input.targets,
    at: input.at,
    days: input.days,
    startDate: input.startDate,
    endDate: input.endDate,
    searchType: input.searchType,
    surface: 'mcp',
  })
  const text = fittedOpenText(opened)
  const anyOpened = opened.some(entry => entry._tag === 'Opened')
  return { isError: !anyOpened, text }
}
