import { siteAnnotationListV1Schemas } from '../annotations'
import { defineSiteRead } from '../define-site-read'

export const listSiteAnnotations = defineSiteRead({
  id: 'partner.sites.annotations.list',
  path: '/sites/{siteId}/annotations',
  scope: 'analytics:read',
  introduced: '7.20.0',
  query: null,
  response: siteAnnotationListV1Schemas,
  reads: 'site.analytics',
  docs: {
    summary: 'List custom Site annotations',
    description: 'Returns custom annotations authored on a Site, ordered by date and creation time.',
    tags: ['Annotations'],
    example: {
      data: {
        annotations: [
          {
            id: 'ann_01',
            siteId: 's_01',
            date: '2026-10-12',
            title: 'Site migration',
            note: 'Moved docs to /docs',
            url: 'https://example.com/changelog',
            createdAt: 1791763200,
            updatedAt: 1791763200,
          },
        ],
      },
    },
  },
})
