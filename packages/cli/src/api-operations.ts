import type { HttpV1OperationDefinition, HttpV1Spend } from '@gscdump/contracts/v1/http'
import { createGscdumpV1Protocol, listHttpOperations } from '@gscdump/contracts/v1/http'

export type Operation = HttpV1OperationDefinition

/** Every hosted v1 operation, by ID. */
export const OPERATIONS: readonly Operation[] = listHttpOperations(createGscdumpV1Protocol())
  .map(({ operation }): Operation => operation)
  .toSorted((left, right) => left.id < right.id ? -1 : 1)

/** A CLI session and a user API key are both a `user_key`. An operation for partners only needs another key. */
export function isCallable(operation: Operation): boolean {
  return operation.auth.credentials.includes('user_key')
}

/** The path under the host. The ID starts with the surface, such as `partner`. */
export function pathOf({ id, path }: Operation): string {
  return `/api/${id.split('.')[0]}/v1${path}`
}

/** A download has no JSON answer, so `api` cannot print it. */
export function isFile({ responses }: Operation): boolean {
  return Object.values(responses).some(({ mediaType }) => mediaType !== undefined)
}

/** What `gscdump api` can call. */
export const CALLABLE: readonly Operation[] = OPERATIONS.filter(operation => isCallable(operation) && !isFile(operation))

const SPENDS: Readonly<Record<HttpV1Spend, string>> = {
  'sites': 'a Site of your Site allowance',
  'url-inspections': 'URL Inspections',
  'indexnow-urls': 'IndexNow URLs',
  'google-submissions': 'Google Submissions',
}

/** What a call can use up, now or later, in words. Null when it uses up nothing. */
export function spendOf({ spends }: Operation): string | null {
  // A newer contract can name something that this table does not know.
  return spends === undefined ? null : SPENDS[spends] ?? spends
}

export function changes({ semantics }: Operation): boolean {
  return semantics.kind === 'mutation'
}

/**
 * Whether a call needs `--yes`. The contract alone decides it. No value that a
 * caller sends can, or a word such as `dryRun` would skip the question.
 */
export function needsYes(operation: Operation): boolean {
  return changes(operation) || spendOf(operation) !== null
}

/**
 * What the contract knows about a call. It never says "uses nothing up": a
 * change without a word in the contract is not a promise that it is free.
 */
export function effectOf(operation: Operation): string {
  const spend = spendOf(operation)
  return `${changes(operation) ? 'changes data' : 'reads data'}${spend ? `, can use up ${spend}` : ''}`
}

/** Why a call without `--yes` stops, and what the user must agree to. */
export function consentMessage(operation: Operation): string {
  const spend = spendOf(operation)
  const effect = [changes(operation) ? 'changes data' : null, spend ? `can use up ${spend}` : null].filter(Boolean).join(' and ')
  return `\`${operation.id}\` ${effect}: ${operation.docs.summary}. Nothing was sent. If the user agrees, add --yes.`
}
