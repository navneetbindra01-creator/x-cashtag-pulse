/**
 * Flag tweets whose view count is an extreme outlier relative to the full
 * set of scraped tweets: more than N standard deviations above the mean
 * (population statistics — the scraped set is treated as the whole population,
 * not a sample).
 */

const DEFAULT_THRESHOLD = 3;

/**
 * @param {number[]} values
 * @returns {{ mean: number, stdDev: number }}
 */
export function computeStats(values) {
  const n = values.length;
  if (n === 0) return { mean: 0, stdDev: 0 };
  const mean = values.reduce((sum, v) => sum + v, 0) / n;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n;
  return { mean, stdDev: Math.sqrt(variance) };
}

/**
 * @param {Array<{views?: number}>} posts
 * @param {{ threshold?: number }} [opts]
 * @returns {Array<object>} new array; each post gains an `isViewOutlier` boolean
 */
export function flagViewOutliers(posts, opts = {}) {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const views = posts.map((p) => Number(p.views) || 0);
  const { mean, stdDev } = computeStats(views);
  const cutoff = mean + threshold * stdDev;
  return posts.map((p) => ({
    ...p,
    isViewOutlier: (Number(p.views) || 0) > cutoff,
  }));
}

/**
 * @param {Array<{views?: number, createdAt?: string}>} posts
 * @param {{ threshold?: number }} [opts]
 * @returns {string[]} sorted, deduped 'YYYY-MM-DD' dates containing an outlier tweet
 */
export function getOutlierDates(posts, opts = {}) {
  const flagged = flagViewOutliers(posts, opts);
  const dates = new Set();
  for (const p of flagged) {
    if (!p.isViewOutlier || !p.createdAt) continue;
    dates.add(String(p.createdAt).slice(0, 10));
  }
  return [...dates].sort();
}

/**
 * Build a chart-ready series aligned to `dates`: the price value at each
 * outlier date, null elsewhere. Meant for a sparse point-only dataset
 * (e.g. a brown asterisk marker) overlaid on a price line chart.
 * @param {string[]} dates
 * @param {(number|null)[]} priceSeries
 * @param {Iterable<string>} outlierDates
 * @returns {(number|null)[]}
 */
export function buildOutlierMarkerSeries(dates, priceSeries, outlierDates) {
  const set =
    outlierDates instanceof Set ? outlierDates : new Set(outlierDates);
  return dates.map((d, i) => (set.has(d) ? priceSeries[i] ?? null : null));
}
