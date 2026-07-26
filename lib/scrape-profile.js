/**
 * Scrape an X account's own profile feed (posts + replies), rather than a
 * keyword/cashtag search, stopping once collected tweets reach a cutoff date.
 */
import { sleep } from "./chrome.js";
import { collectFromPage } from "./scrape-search.js";

/**
 * Accepts a full profile URL, a bare handle, or an @handle and returns the
 * lowercased handle only (any trailing path like /with_replies is dropped).
 * @param {string} input
 * @returns {string}
 */
export function extractHandle(input) {
  if (!input) return "";
  let s = String(input).trim();
  s = s.replace(/^@/, "");
  s = s.replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com)\//i, "");
  s = s.split(/[?#]/)[0];
  s = s.replace(/\/+$/, "");
  const handle = s.split("/").filter(Boolean)[0] || "";
  return handle.toLowerCase();
}

/**
 * @param {string} input - full URL, bare handle, or @handle
 * @param {{ includeReplies?: boolean }} [opts]
 * @returns {{ url: string, handle: string }}
 */
export function buildProfileFeedUrl(input, opts = {}) {
  const handle = extractHandle(input);
  const includeReplies = opts.includeReplies !== false;
  const path = includeReplies ? `${handle}/with_replies` : handle;
  return { url: `https://x.com/${path}`, handle };
}

/**
 * @param {Array<{createdAt?: string}>} posts
 * @returns {string|null} earliest createdAt (ISO string) among the posts, or null
 */
export function oldestDate(posts) {
  let oldest = null;
  for (const p of posts) {
    if (!p.createdAt) continue;
    const t = Date.parse(p.createdAt);
    if (!Number.isFinite(t)) continue;
    if (oldest == null || t < oldest) oldest = t;
  }
  return oldest == null ? null : new Date(oldest).toISOString();
}

/**
 * True once the oldest tweet collected so far is on or before `untilDate` —
 * i.e. scrolling has reached the requested cutoff and can stop.
 * @param {Array<{createdAt?: string}>} posts
 * @param {string|null|undefined} untilDate
 * @returns {boolean}
 */
export function reachedDateCutoff(posts, untilDate) {
  if (!untilDate) return false;
  const cutoff = Date.parse(untilDate);
  if (!Number.isFinite(cutoff)) return false;
  const oldest = oldestDate(posts);
  if (!oldest) return false;
  return Date.parse(oldest) <= cutoff;
}

/**
 * Drop posts older than `untilDate`. Posts with no parseable createdAt are
 * kept (never silently discard data we can't verify).
 * @param {Array<{createdAt?: string}>} posts
 * @param {string|null|undefined} untilDate
 * @returns {Array<object>}
 */
export function filterPostsUntil(posts, untilDate) {
  if (!untilDate) return posts;
  const cutoff = Date.parse(untilDate);
  if (!Number.isFinite(cutoff)) return posts;
  return posts.filter((p) => {
    if (!p.createdAt) return true;
    const t = Date.parse(p.createdAt);
    return !Number.isFinite(t) || t >= cutoff;
  });
}

/**
 * Scroll an account's profile feed (posts + replies by default) and collect
 * tweets until `untilDate` is reached, the feed goes stagnant, or maxScrolls
 * is hit.
 * @param {import('playwright').Page} page
 * @param {string} account - full profile URL, bare handle, or @handle
 * @param {object} [options]
 * @param {string} [options.untilDate] - stop once collected tweets reach this date
 * @param {boolean} [options.includeReplies] - default true
 * @param {number} [options.maxScrolls]
 * @param {number} [options.scrollPauseMs]
 * @param {number} [options.stagnantLimit]
 * @param {boolean} [options.quiet]
 * @returns {Promise<{posts: object[], handle: string, url: string, partial?: boolean, reachedCutoff: boolean}>}
 */
export async function scrapeProfileFeed(page, account, options = {}) {
  const maxScrolls = options.maxScrolls ?? Number(process.env.MAX_SCROLLS || 500);
  const scrollPauseMs =
    options.scrollPauseMs ?? Number(process.env.SCROLL_PAUSE_MS || 1500);
  const stagnantLimit = options.stagnantLimit ?? 5;
  const untilDate = options.untilDate ?? null;
  const quiet = !!options.quiet;
  const log = (...a) => {
    if (!quiet) console.log(...a);
  };

  const { url, handle } = buildProfileFeedUrl(account, options);
  log("Opening profile feed:", url);

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(quiet ? 2500 : 3500);
  await page
    .locator('article[data-testid="tweet"], [data-testid="emptyState"]')
    .first()
    .waitFor({ timeout: quiet ? 15000 : 25000 })
    .catch(() => {});

  const initialArticles = await page.locator('article[data-testid="tweet"]').count();
  log(`Initial tweet articles visible: ${initialArticles}`);

  /** @type {Map<string, object>} */
  const byId = new Map();
  let stagnant = 0;
  let partial = false;
  let reachedCutoff = false;

  function mergeBatch(batch) {
    for (const item of batch) {
      const prev = byId.get(item.statusId);
      if (!prev) {
        byId.set(item.statusId, item);
      } else {
        byId.set(item.statusId, {
          ...prev,
          ...item,
          likes: Math.max(prev.likes || 0, item.likes || 0),
          retweets: Math.max(prev.retweets || 0, item.retweets || 0),
          replies: Math.max(prev.replies || 0, item.replies || 0),
          views: Math.max(prev.views || 0, item.views || 0),
          text: item.text || prev.text,
          createdAt: item.createdAt || prev.createdAt,
          imageUrls:
            item.imageUrls?.length ? item.imageUrls : prev.imageUrls || [],
        });
      }
    }
  }

  try {
    for (let i = 0; i < maxScrolls; i++) {
      const batch = await collectFromPage(page);
      const before = byId.size;
      mergeBatch(batch);
      const after = byId.size;
      const gained = after - before;
      const sample = batch[0];
      const engHint = sample
        ? ` e.g. @${sample.author} ♥${sample.likes} ↻${sample.retweets}`
        : "";
      log(`Scroll ${i + 1}/${maxScrolls}: +${gained} new (total=${after})${engHint}`);

      if (untilDate && reachedDateCutoff([...byId.values()], untilDate)) {
        log(`Reached cutoff date ${untilDate} — stopping.`);
        reachedCutoff = true;
        break;
      }

      if (gained === 0) {
        stagnant += 1;
        if (stagnant >= stagnantLimit) {
          log("No new posts for several scrolls — stopping.");
          break;
        }
      } else {
        stagnant = 0;
      }

      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 1.5));
      await sleep(scrollPauseMs);
    }
  } catch (err) {
    partial = true;
    console.warn(
      `Scrape interrupted (${err.message || err}). Keeping ${byId.size} posts collected so far.`
    );
  }

  let posts = [...byId.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return ta - tb;
  });
  posts = filterPostsUntil(posts, untilDate);

  return { posts, handle, url, partial, reachedCutoff };
}
