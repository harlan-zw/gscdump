import type { IcebergDataset } from './dataset'
import type { IcebergPartitionField } from './schema'
import { defineIcebergDataset } from './dataset'

const BING_PARTITION_SPEC: readonly IcebergPartitionField[] = [
  { sourceColumn: 'site_id', transform: 'identity', name: 'site_id' },
  { sourceColumn: 'date', transform: 'month', name: 'date_month' },
] as const

export const bingTrafficDataset: IcebergDataset = /* @__PURE__ */ defineIcebergDataset({
  namespace: 'bing',
  table: 'traffic',
  identity: { kind: 'site-int', encoding: 'int' },
  columns: [
    { name: 'date', type: 'DATE', required: true },
    { name: 'clicks', type: 'LONG', required: true },
    { name: 'impressions', type: 'LONG', required: true },
    { name: 'observed_at', type: 'STRING', required: true },
  ],
  partition: BING_PARTITION_SPEC,
  naturalKey: ['date', 'observed_at'],
  clusterKey: ['date'],
})

export const bingPagesDataset: IcebergDataset = /* @__PURE__ */ defineIcebergDataset({
  namespace: 'bing',
  table: 'pages',
  identity: { kind: 'site-int', encoding: 'int' },
  columns: [
    { name: 'date', type: 'DATE', required: true },
    { name: 'url', type: 'STRING', required: true },
    { name: 'clicks', type: 'LONG', required: true },
    { name: 'impressions', type: 'LONG', required: true },
    { name: 'avg_click_position', type: 'DOUBLE', required: false },
    { name: 'avg_impression_position', type: 'DOUBLE', required: false },
    { name: 'observed_at', type: 'STRING', required: true },
  ],
  partition: BING_PARTITION_SPEC,
  naturalKey: ['date', 'url', 'observed_at'],
  clusterKey: ['url', 'date'],
})

export const bingKeywordsDataset: IcebergDataset = /* @__PURE__ */ defineIcebergDataset({
  namespace: 'bing',
  table: 'keywords',
  identity: { kind: 'site-int', encoding: 'int' },
  columns: [
    { name: 'date', type: 'DATE', required: true },
    { name: 'query', type: 'STRING', required: true },
    { name: 'query_canonical', type: 'STRING', required: true },
    { name: 'clicks', type: 'LONG', required: true },
    { name: 'impressions', type: 'LONG', required: true },
    { name: 'avg_click_position', type: 'DOUBLE', required: false },
    { name: 'avg_impression_position', type: 'DOUBLE', required: false },
    { name: 'observed_at', type: 'STRING', required: true },
  ],
  partition: BING_PARTITION_SPEC,
  naturalKey: ['date', 'query', 'observed_at'],
  clusterKey: ['query', 'date'],
})

export const bingCrawlDataset: IcebergDataset = /* @__PURE__ */ defineIcebergDataset({
  namespace: 'bing',
  table: 'crawl',
  identity: { kind: 'site-int', encoding: 'int' },
  columns: [
    { name: 'date', type: 'DATE', required: true },
    { name: 'crawled_pages', type: 'INT', required: true },
    { name: 'in_index', type: 'INT', required: true },
    { name: 'in_links', type: 'INT', required: true },
    { name: 'crawl_errors', type: 'INT', required: true },
    { name: 'blocked_by_robots_txt', type: 'INT', required: true },
    { name: 'contains_malware', type: 'INT', required: true },
    { name: 'code_2xx', type: 'INT', required: true },
    { name: 'code_301', type: 'INT', required: true },
    { name: 'code_302', type: 'INT', required: true },
    { name: 'code_4xx', type: 'INT', required: true },
    { name: 'code_5xx', type: 'INT', required: true },
    { name: 'all_other_codes', type: 'INT', required: true },
    { name: 'connection_timeout', type: 'INT', required: false },
    { name: 'dns_failures', type: 'INT', required: false },
    { name: 'observed_at', type: 'STRING', required: true },
  ],
  partition: BING_PARTITION_SPEC,
  naturalKey: ['date', 'observed_at'],
  clusterKey: ['date'],
})

export const BING_ICEBERG_DATASETS: {
  readonly traffic: IcebergDataset
  readonly pages: IcebergDataset
  readonly keywords: IcebergDataset
  readonly crawl: IcebergDataset
} = {
  traffic: bingTrafficDataset,
  pages: bingPagesDataset,
  keywords: bingKeywordsDataset,
  crawl: bingCrawlDataset,
} as const

export type BingIcebergTableName = keyof typeof BING_ICEBERG_DATASETS
