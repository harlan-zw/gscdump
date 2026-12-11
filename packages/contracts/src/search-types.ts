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

export const GENERATIVE_AI_TABLE_DIMENSIONS = {
  generative_ai_dates: 'date',
  generative_ai_pages: 'page',
  generative_ai_countries: 'country',
  generative_ai_devices: 'device',
} as const

export type GenerativeAiTable = keyof typeof GENERATIVE_AI_TABLE_DIMENSIONS
export type GenerativeAiSearchType = typeof GENERATIVE_AI_SEARCH_TYPES[number]

export const GENERATIVE_AI_TABLES = Object.keys(GENERATIVE_AI_TABLE_DIMENSIONS) as readonly GenerativeAiTable[]

export function isGenerativeAiTable(table: string): table is GenerativeAiTable {
  return Object.hasOwn(GENERATIVE_AI_TABLE_DIMENSIONS, table)
}

export function generativeAiTableSupportsSearchType(table: GenerativeAiTable, type: GscSearchType): type is GenerativeAiSearchType {
  return (GENERATIVE_AI_SEARCH_TYPES as readonly string[]).includes(type)
    && (table !== 'generative_ai_devices' || type !== 'discover')
}
