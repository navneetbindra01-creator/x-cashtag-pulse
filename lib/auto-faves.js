/**
 * Auto min_faves: sample likes from 4 calendar windows, average, round.
 *
 * Windows (relative to today):
 *   1) current-30d  → current
 *   2) current-180d → current-90d
 *   3) current-360d → current-250d
 *   4) current-500d → current-400d
 *
 * Up to 10 tweets per window (target 40 samples).
 */

/**
 * @param {Date} [now]
 * @returns {{ label: string, since: string, until: string }[]}
 */
export function sampleWindows(now = new Date()) {
  const day = (d) => {
    const x = new Date(d);
    return x.toISOString().slice(0, 10);
  };
  const ago = (n) => {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
    d.setUTCDate(d.getUTCDate() - n);
    return day(d);
  };
  // X `until:` is exclusive — use day after end of inclusive window
  const tomorrow = ago(-1);

  return [
    { label: "0–30d", since: ago(30), until: tomorrow },
    { label: "90–180d", since: ago(180), until: ago(90) },
    { label: "250–360d", since: ago(360), until: ago(250) },
    { label: "400–500d", since: ago(500), until: ago(400) },
  ];
}

/** True if query already pins min_faves. */
export function hasMinFaves(query) {
  return /\bmin_faves\s*:\s*\d+/i.test(String(query || ""));
}

/** Strip min_faves / since / until so we can rebuild sampling queries. */
export function baseQueryTerms(query) {
  return String(query || "")
    .replace(/\bmin_faves\s*:\s*\d+/gi, " ")
    .replace(/\bsince\s*:\s*\d{4}-\d{2}-\d{2}/gi, " ")
    .replace(/\buntil\s*:\s*\d{4}-\d{2}-\d{2}/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Inject or replace min_faves:N in a query string.
 */
export function withMinFaves(query, n) {
  const q = String(query || "").trim();
  const token = `min_faves:${Math.max(1, Math.round(n))}`;
  if (hasMinFaves(q)) {
    return q.replace(/\bmin_faves\s*:\s*\d+/gi, token);
  }
  return q ? `${q} ${token}` : token;
}

/**
 * Round an average like-count into a practical X min_faves threshold.
 */
export function niceMinFaves(avg) {
  if (!Number.isFinite(avg) || avg <= 0) return 1;
  if (avg < 10) return Math.max(1, Math.round(avg));
  if (avg < 50) return Math.round(avg / 5) * 5;
  if (avg < 200) return Math.round(avg / 10) * 10;
  if (avg < 1000) return Math.round(avg / 50) * 50;
  if (avg < 5000) return Math.round(avg / 100) * 100;
  if (avg < 20000) return Math.round(avg / 500) * 500;
  return Math.round(avg / 1000) * 1000;
}

/**
 * Mean of like counts (zeros included only if present in sample).
 * @param {number[]} likes
 */
export function averageLikes(likes) {
  const nums = (likes || []).filter((n) => Number.isFinite(n) && n >= 0);
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/**
 * Build sampling queries for each window from a user query (cashtag/terms).
 * Samples use min_faves:2 so zero-like tweets never enter the average.
 * @param {string} userQuery
 * @param {Date} [now]
 */
export function buildSampleQueries(userQuery, now = new Date()) {
  const base = baseQueryTerms(userQuery);
  if (!base) throw new Error("Cannot auto min_faves: empty base query terms");
  return sampleWindows(now).map((w) => ({
    ...w,
    // min_faves:2 drops zero-engagement noise from the auto threshold sample
    query: `${base} since:${w.since} until:${w.until} min_faves:2`,
  }));
}

/**
 * Run 4-window sampling via scrapeSearch and return auto min_faves.
 *
 * @param {import('playwright').Page} page
 * @param {string} userQuery
 * @param {(page: any, query: string, opts?: object) => Promise<{posts: object[]}>} scrapeSearch
 * @param {{ perWindow?: number, now?: Date }} [opts]
 */
export async function estimateMinFaves(page, userQuery, scrapeSearch, opts = {}) {
  const perWindow = opts.perWindow ?? 10;
  const now = opts.now ?? new Date();
  const windows = buildSampleQueries(userQuery, now);
  const samples = [];

  console.log("\n========== AUTO min_faves ==========");
  console.log(`Sampling up to ${perWindow} tweets × ${windows.length} windows`);
  console.log(`Base terms: ${baseQueryTerms(userQuery)}`);
  console.log("Sample filter: min_faves:2 (exclude zero-like tweets)");

  for (const w of windows) {
    console.log(`\n— Window ${w.label}: ${w.since} → ${w.until}`);
    let posts = [];
    try {
      const result = await scrapeSearch(page, w.query, {
        maxPosts: perWindow,
        maxScrolls: 20,
        stagnantLimit: 3,
        scrollPauseMs: Number(process.env.SCROLL_PAUSE_MS || 1500),
        quiet: true,
      });
      posts = result.posts || [];
    } catch (e) {
      console.warn(`  Window ${w.label} failed:`, e.message || e);
    }

    // Cap to perWindow newest-first already sorted asc — take first perWindow
    const take = posts.slice(0, perWindow);
    const likes = take.map((p) => p.likes || 0);
    const avg =
      likes.length > 0
        ? likes.reduce((a, b) => a + b, 0) / likes.length
        : null;
    console.log(
      `  Collected ${take.length} tweets` +
        (avg != null
          ? `; window avg likes ≈ ${Math.round(avg)}`
          : "; no tweets")
    );
    samples.push({
      label: w.label,
      since: w.since,
      until: w.until,
      query: w.query,
      count: take.length,
      likes,
      avgLikes: avg,
      posts: take.map((p) => ({
        statusId: p.statusId,
        author: p.author,
        likes: p.likes || 0,
        createdAt: p.createdAt,
      })),
    });
  }

  const allLikes = samples.flatMap((s) => s.likes);
  const rawAvg = averageLikes(allLikes);
  const minFaves = rawAvg == null ? 50 : niceMinFaves(rawAvg);

  console.log("\n— Aggregate");
  console.log(`  Total sample tweets: ${allLikes.length}`);
  console.log(
    rawAvg == null
      ? "  No likes sampled — falling back to min_faves:50"
      : `  Mean likes: ${rawAvg.toFixed(1)} → min_faves:${minFaves}`
  );
  console.log("====================================\n");

  return {
    minFaves,
    rawAverage: rawAvg,
    sampleCount: allLikes.length,
    windows: samples,
    fallback: rawAvg == null,
  };
}
