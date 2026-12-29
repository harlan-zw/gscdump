/**
 * The state of a compared row, for every engine that joins two windows.
 *
 * A metric threshold tests one window of a row: the current window, or the
 * previous window when the row is lost. A row that fails the test is absent
 * from the answer. It never comes back as a row with zero clicks.
 *
 * No imports: the columnar pack runs in browsers without the SQL compiler.
 */

/** {@link isLostRow} over the join aliases `c` (current) and `p` (previous). */
export const LOST_ROW_SQL = 'COALESCE(p.impressions, 0) > 0 AND COALESCE(c.impressions, 0) = 0'

/** A lost row had impressions in the previous window and has none in the current window. */
export function isLostRow(currentImpressions: number, previousImpressions: number): boolean {
  return previousImpressions > 0 && currentImpressions === 0
}
