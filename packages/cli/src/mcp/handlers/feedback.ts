import type { PapercutReceipt } from '../../papercut'
import type { SubmitFeedbackInput } from '../types'
import { buildPapercutBody, sendPapercut } from '../../papercut'

export async function submitFeedback(
  input: SubmitFeedbackInput,
  deps: { environment?: Record<string, string | undefined>, fetch?: typeof fetch } = {},
): Promise<PapercutReceipt> {
  const built = buildPapercutBody({
    ...input,
    command: input.operation,
    surface: input.surface ?? 'mcp',
  })
  if (built._tag === 'Err')
    throw new Error(`Invalid feedback: ${built.message}`)

  const result = await sendPapercut(built.body, deps)
  if (result._tag === 'Err')
    throw new Error(result.message)

  return result.receipt
}
