// Written by scripts/generate-v1-contracts.mjs. Do not edit it by hand.

import { getCanonicalMismatches } from './canonical-mismatches'
import { getChartAnnotations } from './chart-annotations'
import { getContentVelocity } from './content-velocity'
import { getCtrCurve } from './ctr-curve'
import { getDarkTraffic } from './dark-traffic'
import { getDeviceGap } from './device-gap'
import { inspectSiteSitemap } from './inspect-site-sitemap'
import { getKeywordBreadth } from './keyword-breadth'
import { getPageTrend } from './page-trend'
import { getPositionDistribution } from './position-distribution'
import { getQueryTrend } from './query-trend'
import { getSiteAnalysis } from './site-analysis'
import { getSiteAnalysisBundle } from './site-analysis-bundle'
import { getSiteAnalyticsCoverage } from './site-analytics-coverage'
import { listSiteAnnotations } from './site-annotations'
import { getSiteBingData } from './site-bing-data'
import { getSiteBingDataTotals } from './site-bing-data-totals'
import { listSiteBingIndexingEvidence } from './site-bing-indexing-evidence'
import { listSiteGoogleSubmissionReceipts } from './site-google-submission-receipts'
import { getSiteIndexNowConnection } from './site-index-now-connection'
import { listSiteIndexNowSubmissionReceipts } from './site-index-now-submission-receipts'
import { getSiteIndexing } from './site-indexing'
import { getSiteIndexingDiagnostics } from './site-indexing-diagnostics'
import { listSiteIndexingTransitions } from './site-indexing-transitions'
import { listSiteIndexingUrls } from './site-indexing-urls'
import { getSiteSitemapChanges } from './site-sitemap-changes'
import { getSiteSitemapSubmission } from './site-sitemap-submission'
import { getSiteSitemaps } from './site-sitemaps'
import { listSiteSubmissionOutcomes } from './site-submission-outcomes'
import { getSiteSubmissionSummary } from './site-submission-summary'
import { listSiteWatchedUrls } from './site-watched-urls'
import { getSitemapExport } from './sitemap-export'
import { listSitemapUrls } from './sitemap-urls'
import { getTopAssociation } from './top-association'

export const siteReads = {
  getCanonicalMismatches,
  getChartAnnotations,
  getContentVelocity,
  getCtrCurve,
  getDarkTraffic,
  getDeviceGap,
  getKeywordBreadth,
  getPageTrend,
  getPositionDistribution,
  getQueryTrend,
  getSiteAnalysis,
  getSiteAnalysisBundle,
  getSiteAnalyticsCoverage,
  getSiteBingData,
  getSiteBingDataTotals,
  getSiteIndexNowConnection,
  getSiteIndexing,
  getSiteIndexingDiagnostics,
  getSiteSitemapChanges,
  getSiteSitemapSubmission,
  getSiteSitemaps,
  getSiteSubmissionSummary,
  getSitemapExport,
  getTopAssociation,
  inspectSiteSitemap,
  listSiteAnnotations,
  listSiteBingIndexingEvidence,
  listSiteGoogleSubmissionReceipts,
  listSiteIndexNowSubmissionReceipts,
  listSiteIndexingTransitions,
  listSiteIndexingUrls,
  listSiteSubmissionOutcomes,
  listSiteWatchedUrls,
  listSitemapUrls,
}
