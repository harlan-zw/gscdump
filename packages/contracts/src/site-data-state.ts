// Wire shape of a Site data state: what gscdump knows about each of a Site's
// data sets, in three regions. gscdump sends facts, never a view. Only a
// consumer knows its own pauses and setup, so only a consumer can decide what
// to show. `viewOf` in `@gscdump/sdk/lifecycle` reads the three regions.
import { z } from 'zod'

/** The data sets a lifecycle Site can carry a Site data state for. */
export const SITE_DATA_SETS = [
  'searchConsole',
  'indexing',
  'sitemaps',
  'bing',
  'indexNow',
  'generativeAi',
  'socialProfiles',
] as const

export type SiteDataSet = typeof SITE_DATA_SETS[number]

/**
 * Why a data set can never exist for the Site.
 *
 * - `not_enabled`: gscdump does not offer the data set for this Site.
 * - `not_supported`: the property or profile type has no such data.
 */
export const SITE_DATA_NOT_APPLICABLE_REASONS = ['not_enabled', 'not_supported'] as const

/**
 * The setup step that is missing.
 *
 * - `account_not_connected`: no Google or Bing account is connected.
 * - `not_linked`: the account is connected, and the Site is not linked to it.
 * - `not_verified`: the provider has not verified the Site yet.
 * - `inspection_off`: URL Inspection is off for the Site.
 * - `no_key`: the Site has no IndexNow key.
 * - `key_not_verified`: gscdump has never read the IndexNow key file.
 * - `no_profile`: no social profile is attached.
 */
export const SITE_DATA_LINK_GAPS = [
  'account_not_connected',
  'not_linked',
  'not_verified',
  'inspection_off',
  'no_key',
  'key_not_verified',
  'no_profile',
] as const

/**
 * Access that worked and stopped, or that Google refuses. A person must repair
 * it. A provider that does not answer is `work: failed`, never a fault.
 *
 * - `reauth_required`: the account must sign in again. The provider no longer accepts its grant, the
 *   grant has no refresh token, or the Google connection now belongs to another partner.
 * - `relink_required`: the account works, and the Site must be linked to it again. A new sign-in
 *   changes nothing.
 * - `scope_missing`: the grant lacks a scope the data set needs.
 * - `permission_lost`: the account no longer has the property.
 * - `property_unverified`: the account has the property and is not verified for it.
 * - `insufficient_permission`: the account can read the property, and the data set needs a higher level.
 * - `key_rejected`: a verified IndexNow key no longer works.
 */
export const SITE_DATA_ACCESS_FAULTS = [
  'reauth_required',
  'relink_required',
  'scope_missing',
  'permission_lost',
  'property_unverified',
  'insufficient_permission',
  'key_rejected',
] as const

/**
 * Why gscdump does no work for the data set.
 *
 * - `size_limit`, `sitemap_limit`, `size_unknown`: gscdump holds the Site. See `SITE_HOLD_REASONS`.
 * - `idle`: nobody has read the Site for a while.
 * - `billing`: the gscdump.com account that owns the Site has a payment due.
 * - `owner`: a person turned the data set off.
 */
export const SITE_DATA_PAUSES = [
  'size_limit',
  'sitemap_limit',
  'size_unknown',
  'idle',
  'billing',
  'owner',
] as const

export const SITE_DATA_WORK_STEPS = ['queued', 'running', 'preparing'] as const

/**
 * Who has to act before work succeeds.
 *
 * - `provider`: Google or Bing did not answer.
 * - `quota`: an allowance is used up. Work starts again when it resets.
 * - `ours`: gscdump failed.
 * - `site`: the Site's own files or host failed, such as a sitemap that returns 404.
 */
export const SITE_DATA_FAILURES = ['provider', 'quota', 'ours', 'site'] as const

const instant = z.iso.datetime()
/** Null when the host stores no such time. The key stays, so a host never drops it by mistake. */
const knownInstant = instant.nullable()
const milliseconds = z.number().int().nonnegative()
const complete = z.boolean()

const coversShape = { from: z.iso.date(), to: z.iso.date() }
const emptyShape = { _tag: z.literal('empty'), askedAt: knownInstant, freshUntil: knownInstant, complete }
const heldShape = { _tag: z.literal('held'), lastRowAt: z.iso.date().nullable(), freshUntil: knownInstant, complete }
const movingShape = { _tag: z.literal('moving'), step: z.enum(SITE_DATA_WORK_STEPS), since: instant, waitMs: milliseconds }
const failedShape = { _tag: z.literal('failed'), cause: z.enum(SITE_DATA_FAILURES) }

const accessProducer = z.discriminatedUnion('_tag', [
  z.strictObject({ _tag: z.literal('not_applicable'), reason: z.enum(SITE_DATA_NOT_APPLICABLE_REASONS) }),
  z.strictObject({ _tag: z.literal('unlinked'), gap: z.enum(SITE_DATA_LINK_GAPS) }),
  z.strictObject({ _tag: z.literal('linked') }),
  z.strictObject({ _tag: z.literal('broken'), fault: z.enum(SITE_DATA_ACCESS_FAULTS) }),
])
const dataProducer = z.discriminatedUnion('_tag', [
  z.strictObject({ _tag: z.literal('none') }),
  z.strictObject({ _tag: z.literal('live') }),
  z.strictObject(emptyShape),
  z.strictObject({ ...heldShape, covers: z.strictObject(coversShape).nullable() }),
])
const workProducer = z.discriminatedUnion('_tag', [
  z.strictObject({ _tag: z.literal('idle') }),
  z.strictObject(movingShape),
  z.strictObject({ _tag: z.literal('paused'), by: z.enum(SITE_DATA_PAUSES) }),
  z.strictObject(failedShape),
])

/**
 * The fallback every region has from its first version. A tag, `step`, or
 * `cause` that this version does not know reads as `unknown`. A lifecycle holds
 * every Site of a user, so one new value must never fail the whole read.
 * A known tag with a wrong field is still refused.
 */
function newerRegion(knownTags: readonly string[], closed: Readonly<Record<string, readonly string[]>> = {}): z.ZodType<{ _tag: 'unknown' }, { _tag: string }> {
  return z.looseObject({ _tag: z.string() })
    .refine(region => !knownTags.includes(region._tag)
      || Object.entries(closed).some(([field, known]) => typeof region[field] === 'string' && !known.includes(region[field])))
    .transform(() => ({ _tag: 'unknown' as const }))
}

const accessClient = z.union([
  z.discriminatedUnion('_tag', [
    z.looseObject({ _tag: z.literal('not_applicable'), reason: z.string() }),
    z.looseObject({ _tag: z.literal('unlinked'), gap: z.string() }),
    z.looseObject({ _tag: z.literal('linked') }),
    z.looseObject({ _tag: z.literal('broken'), fault: z.string() }),
  ]),
  newerRegion(['not_applicable', 'unlinked', 'linked', 'broken']),
])
const dataClient = z.union([
  z.discriminatedUnion('_tag', [
    z.looseObject({ _tag: z.literal('none') }),
    z.looseObject({ _tag: z.literal('live') }),
    z.looseObject(emptyShape),
    z.looseObject({ ...heldShape, covers: z.looseObject(coversShape).nullable() }),
  ]),
  newerRegion(['none', 'live', 'empty', 'held']),
])
const workClient = z.union([
  z.discriminatedUnion('_tag', [
    z.looseObject({ _tag: z.literal('idle') }),
    z.looseObject(movingShape),
    z.looseObject({ _tag: z.literal('paused'), by: z.string() }),
    z.looseObject(failedShape),
  ]),
  newerRegion(['idle', 'moving', 'paused', 'failed'], { step: SITE_DATA_WORK_STEPS, cause: SITE_DATA_FAILURES }),
])

/**
 * One data set of one Site.
 *
 * - `access`: can gscdump ask the provider about this Site?
 * - `data`: what does gscdump hold? `held` means it holds rows, and
 *   `lastRowAt: null` means it does not know their days. `empty` means the
 *   provider answered and has nothing. Covered days alone prove neither: a host
 *   that cannot tell whether a row exists leaves the entry out. `live` means
 *   each read asks the provider, so there is nothing to wait for.
 * - `work`: is anything on its way? `since` is a stored time of progress, never
 *   the time of the read. Work is late when it still moves `waitMs` after `since`.
 *
 * `covers` and `lastRowAt` are the provider's calendar days, ends included.
 * A null `freshUntil` means the age is not known, so a client never calls the
 * data stale. A null `askedAt` means the host stores no time for the answer.
 */
export const siteDataStateV1Schemas = {
  producer: z.strictObject({ access: accessProducer, data: dataProducer, work: workProducer }),
  client: z.looseObject({ access: accessClient, data: dataClient, work: workClient }),
}

/** Every data set gscdump reports for one Site. An absent key means gscdump says nothing about it, or cannot tell. */
export const siteDataStatesV1Schemas = {
  producer: z.strictObject({
    searchConsole: siteDataStateV1Schemas.producer.optional(),
    indexing: siteDataStateV1Schemas.producer.optional(),
    sitemaps: siteDataStateV1Schemas.producer.optional(),
    bing: siteDataStateV1Schemas.producer.optional(),
    indexNow: siteDataStateV1Schemas.producer.optional(),
    generativeAi: siteDataStateV1Schemas.producer.optional(),
    socialProfiles: siteDataStateV1Schemas.producer.optional(),
  } satisfies Record<SiteDataSet, unknown>),
  client: z.looseObject({
    searchConsole: siteDataStateV1Schemas.client.optional(),
    indexing: siteDataStateV1Schemas.client.optional(),
    sitemaps: siteDataStateV1Schemas.client.optional(),
    bing: siteDataStateV1Schemas.client.optional(),
    indexNow: siteDataStateV1Schemas.client.optional(),
    generativeAi: siteDataStateV1Schemas.client.optional(),
    socialProfiles: siteDataStateV1Schemas.client.optional(),
  } satisfies Record<SiteDataSet, unknown>),
}

/** What a host sends for one data set. */
export type SiteDataState = z.infer<typeof siteDataStateV1Schemas.producer>
/** What a client reads for one data set. A region can be `unknown`, and reasons are open strings. */
export type SiteDataStateClient = z.infer<typeof siteDataStateV1Schemas.client>
/** What a host sends as `dataStates` on a lifecycle Site. */
export type SiteDataStates = z.infer<typeof siteDataStatesV1Schemas.producer>
/** What a client reads as `dataStates` on a lifecycle Site. */
export type SiteDataStatesClient = z.infer<typeof siteDataStatesV1Schemas.client>
