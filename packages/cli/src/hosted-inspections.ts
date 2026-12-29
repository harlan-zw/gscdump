import type { AnswerDataStateClient } from '@gscdump/contracts'
import type { GscdumpV1Client, GscdumpV1OperationResponse } from '@gscdump/sdk/v1'
import type { SiteManager } from './auth-state'
import type { SiteNote } from './hosted-query'
import type { HostedSite } from './hosted-site'
import type { NoRows } from './site-state'
import { siteSettingsPlace } from './auth-state'
import { siteNoteLine } from './hosted-query'
import { failureText } from './hosted-session'

// The hosted indexing reads answer from stored URL Inspections. Without one they
// send zeros and empty lists, and those look like a Site without a problem.

type IndexingSummary = GscdumpV1OperationResponse<'partner.sites.indexing.get'>['data']

/** The hosted Site of an indexing read, as `resolveHostedSite` returns it. */
export interface InspectedSite {
  client: GscdumpV1Client
  site: HostedSite
  siteManager: SiteManager
  note: SiteNote | null
}

/** Why the indexing summary of a Site holds no verdict. Null when a URL was inspected. */
export function noInspections(summary: IndexingSummary, { site, siteManager, note }: InspectedSite): NoRows | null {
  if (summary.summary.totalUrls > 0 || summary.trend.some(day => day.totalUrls > 0))
    return null
  const step = note?.nextStep
    ? siteNoteLine(note)
    : summary.meta.inspectionEnabled === false
      ? `URL Inspection is off for this Site. Turn it on ${siteSettingsPlace(siteManager)}.`
      : `To check up to 10 URLs now, run \`gscdump indexing inspect <url> --site ${site.siteUrl} --yes\`. It spends URL Inspections.`
  return {
    why: 'no_answer',
    message: `No URL Inspection is stored for ${site.siteUrl} yet. gscdump has not checked its URLs with Google, so this does not mean that they are healthy. ${step}`,
  }
}

/**
 * The same for an empty answer that does not say whether a URL was inspected.
 * It reads the indexing summary once. That spends no URL Inspection.
 */
export async function explainEmptyInspections(target: InspectedSite): Promise<NoRows | null> {
  return target.client.getSiteIndexing({ params: { siteId: target.site.siteId }, query: { days: 28 } }).then(
    ({ data }) => noInspections(data, target),
    // The empty answer itself was read, so the command does not fail. It only claims nothing.
    (error: unknown) => ({
      why: 'no_answer' as const,
      message: `gscdump could not check whether a URL Inspection is stored for ${target.site.siteUrl}: ${failureText(error)}. Do not read this empty answer as healthy.`,
    }),
  )
}

/** Put the reason for an empty answer in the JSON output, at `meta.noRows`. */
export function withNoRows<T extends { meta: object }>(data: T, noRows: NoRows | null): T {
  return noRows ? { ...data, meta: { ...data.meta, noRows } } : data
}

/** Keep the state that gscdump.com sent with a hosted answer, at `meta.dataState` of the JSON output. */
export function withDataState<T extends { meta: object }>(data: T, { dataState }: { dataState?: AnswerDataStateClient }): T {
  return dataState ? { ...data, meta: { ...data.meta, dataState } } : data
}
