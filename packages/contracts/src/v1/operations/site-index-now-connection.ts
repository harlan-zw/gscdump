import { defineSiteRead } from '../define-site-read'
import { indexNowConnectionV1Schemas } from '../indexnow'

export const getSiteIndexNowConnection = defineSiteRead({
  id: 'partner.sites.indexing.indexnow.connection.get',
  path: '/sites/{siteId}/indexing/indexnow/connection',
  scope: 'indexing:read',
  introduced: '1.7.0',
  query: null,
  response: indexNowConnectionV1Schemas,
  reads: 'site.indexing',
  docs: {
    summary: 'Get IndexNow connection',
    description: 'Returns the exact Site host, IndexNow key verification state, and automatic sending state.',
    tags: ['Indexing'],
    example: {
      data: { _tag: 'disconnected', host: 'example.com' },
    },
  },
})
