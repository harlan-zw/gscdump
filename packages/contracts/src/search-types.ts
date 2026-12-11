export const GSC_SEARCH_TYPES = {
  WEB: 'web',
  IMAGE: 'image',
  VIDEO: 'video',
  NEWS: 'news',
  DISCOVER: 'discover',
  GOOGLE_NEWS: 'googleNews',
  WEB_MULTIMODAL: 'webMultimodal',
} as const

export type GscSearchType = typeof GSC_SEARCH_TYPES[keyof typeof GSC_SEARCH_TYPES]

export const GENERATIVE_AI_SEARCH_TYPES = ['web', 'webMultimodal', 'discover'] as const
export const GENERATIVE_AI_DIMENSIONS = ['date', 'page', 'country', 'device'] as const
export const GENERATIVE_AI_FIRST_DATE = '2026-05-18'
