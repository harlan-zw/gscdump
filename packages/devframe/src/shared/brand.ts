// Brand terms and the Brand query rule. Browser-safe: the panel bundles it.

/**
 * Saved Brand terms, one per line or separated by commas, as gscdump.com
 * stores them. Terms are lowercase and unique.
 */
export function parseBrandTerms(value: unknown): string[] {
  if (typeof value !== 'string')
    return []
  return [...new Set(value.split(/[\r\n,]+/).map(term => term.trim().toLowerCase()).filter(Boolean))]
}

/**
 * A query is a Brand query when it contains a Brand term, ignoring case. This
 * is the rule of the gscdump `brand` analyzer.
 */
export function isBrandQuery(query: string, terms: readonly string[]): boolean {
  const text = query.toLowerCase()
  return terms.some(term => text.includes(term))
}
