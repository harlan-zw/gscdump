import { chartAnnotationsQueryV1Schema, chartAnnotationsV1Schemas } from '../annotations'
import { defineSiteRead } from '../define-site-read'

export const getChartAnnotations = defineSiteRead({
  id: 'partner.sites.chart_annotations.list',
  path: '/sites/{siteId}/chart-annotations',
  scope: 'analytics:read',
  introduced: '7.20.0',
  query: chartAnnotationsQueryV1Schema,
  response: chartAnnotationsV1Schemas,
  reads: 'site.analytics',
  docs: {
    summary: 'List chart annotations',
    description: 'Returns custom Site annotations and mirrored Google Search ranking updates for a Site, optionally bounded by startDate and endDate.',
    tags: ['Annotations'],
    example: {
      query: { startDate: '2026-10-01', endDate: '2026-10-31' },
      data: {
        annotations: [
          {
            id: 'ann_01',
            date: '2026-10-12',
            label: 'Site migration',
            description: 'Moved docs to /docs',
            href: 'https://example.com/changelog',
            category: 'custom',
            tone: 'neutral',
            editable: true,
          },
        ],
      },
    },
  },
})
