/**
 * Scrape X advanced search results with engagement metrics.
 * Captures: author, text, createdAt, likes, retweets, replies, views.
 */
import { sleep } from "./chrome.js";
import { writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

/**
 * Build search URL. Query may already include since:/until:/min_faves: etc.
 * @param {string} query - full X advanced search string
 * @param {{ tab?: 'live'|'top' }} opts
 */
export function buildSearchUrl(query, opts = {}) {
  const tab = opts.tab || "live";
  const f = tab === "top" ? "top" : "live";
  const q = encodeURIComponent(query.trim());
  return {
    url: `https://x.com/search?q=${q}&src=typed_query&f=${f}`,
    fullQuery: query.trim(),
  };
}

/**
 * Parse engagement counts from X UI strings ("1.2K", "3,408", "1.5M").
 */
export function parseCount(raw) {
  if (raw == null || raw === "") return 0;
  const s = String(raw).trim().replace(/,/g, "").toUpperCase();
  if (!s) return 0;
  const m = s.match(/^([\d.]+)\s*([KMB])?$/i);
  if (!m) {
    const n = parseInt(s.replace(/[^\d]/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }
  let n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = (m[2] || "").toUpperCase();
  if (unit === "K") n *= 1_000;
  else if (unit === "M") n *= 1_000_000;
  else if (unit === "B") n *= 1_000_000_000;
  return Math.round(n);
}

/**
 * Collect tweets currently rendered on the search page (full engagement).
 */
export async function collectFromPage(page) {
  return page.evaluate(() => {
    function parseCountLocal(raw) {
      if (raw == null || raw === "") return 0;
      const s = String(raw).trim().replace(/,/g, "").toUpperCase();
      if (!s) return 0;
      const m = s.match(/^([\d.]+)\s*([KMB])?$/i);
      if (!m) {
        const n = parseInt(s.replace(/[^\d]/g, ""), 10);
        return Number.isFinite(n) ? n : 0;
      }
      let n = parseFloat(m[1]);
      if (!Number.isFinite(n)) return 0;
      const unit = (m[2] || "").toUpperCase();
      if (unit === "K") n *= 1e3;
      else if (unit === "M") n *= 1e6;
      else if (unit === "B") n *= 1e9;
      return Math.round(n);
    }

    /** Extract count from button aria-label e.g. "408 Likes. Like" / "15 reposts" */
    function countFromTestId(article, testId, labelHints) {
      const el =
        article.querySelector(`[data-testid="${testId}"]`) ||
        article.querySelector(`[data-testid="${testId}"] span`);
      // Prefer the interactive button
      const btn =
        article.querySelector(`button[data-testid="${testId}"]`) ||
        article.querySelector(`[data-testid="${testId}"]`);
      if (btn) {
        const aria = btn.getAttribute("aria-label") || "";
        // "408 Likes. Like" / "15 Reposts. Repost" / "69 Replies. Reply"
        const am = aria.match(/([\d,.]+[KkMmBb]?)\s*(Like|Likes|Repost|Reposts|Retweet|Retweets|Repl)/i);
        if (am) return parseCountLocal(am[1]);
        // Sometimes count is in nested span text
        const spans = btn.querySelectorAll("span");
        for (const sp of spans) {
          const t = (sp.textContent || "").trim();
          if (/^[\d,.]+[KkMmBb]?$/.test(t)) return parseCountLocal(t);
        }
      }
      // Fallback: scan group aria-labels
      const group = article.querySelector('[role="group"]');
      if (group) {
        for (const node of group.querySelectorAll("[aria-label]")) {
          const aria = node.getAttribute("aria-label") || "";
          for (const hint of labelHints) {
            const re = new RegExp(
              `([\\d,.]+[KkMmBb]?)\\s*${hint}`,
              "i"
            );
            const m = aria.match(re);
            if (m) return parseCountLocal(m[1]);
          }
        }
      }
      return 0;
    }

    function imagesFromArticle(article) {
      const urls = [];
      const imgs = article.querySelectorAll(
        'div[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media"]'
      );
      for (const img of imgs) {
        const src = img.getAttribute("src");
        if (src && !urls.includes(src)) urls.push(src);
      }
      return urls;
    }

    function viewsFromArticle(article) {
      // analytics / views link
      const analytics = article.querySelector('a[href*="/analytics"]');
      if (analytics) {
        const aria = analytics.getAttribute("aria-label") || "";
        const m = aria.match(/([\d,.]+[KkMmBb]?)\s*view/i);
        if (m) return parseCountLocal(m[1]);
        const t = (analytics.textContent || "").trim();
        if (/^[\d,.]+[KkMmBb]?$/.test(t)) return parseCountLocal(t);
      }
      for (const node of article.querySelectorAll("[aria-label]")) {
        const aria = node.getAttribute("aria-label") || "";
        const m = aria.match(/([\d,.]+[KkMmBb]?)\s*view/i);
        if (m) return parseCountLocal(m[1]);
      }
      return 0;
    }

    const found = [];
    const articles = document.querySelectorAll('article[data-testid="tweet"]');

    for (const article of articles) {
      const statusLinks = [...article.querySelectorAll('a[href*="/status/"]')];
      let main = null;
      for (const a of statusLinks) {
        const href = a.getAttribute("href") || "";
        const m = href.match(/\/([^/?#]+)\/status\/(\d+)/);
        if (!m) continue;
        // Prefer the status that is not a quote/embed — first match is usually main
        if (!main) {
          main = { author: m[1].toLowerCase(), statusId: m[2] };
        }
      }
      if (!main) continue;

      // Prefer author from User-Name block
      const userLink = article.querySelector(
        'div[data-testid="User-Name"] a[href^="/"]'
      );
      if (userLink) {
        const uh = (userLink.getAttribute("href") || "")
          .replace(/^\//, "")
          .split(/[?#]/)[0];
        if (uh && !uh.includes("/")) main.author = uh.toLowerCase();
      }

      let text = "";
      const textEl = article.querySelector('[data-testid="tweetText"]');
      if (textEl) text = (textEl.innerText || textEl.textContent || "").trim();

      let createdAt = null;
      const timeEl = article.querySelector("time");
      if (timeEl) createdAt = timeEl.getAttribute("datetime") || null;

      const likes = countFromTestId(article, "like", ["likes?", "like"]);
      const retweets = countFromTestId(article, "retweet", [
        "reposts?",
        "retweets?",
        "reposts?",
        "repost",
      ]);
      const replies = countFromTestId(article, "reply", ["replies?", "reply"]);
      const views = viewsFromArticle(article);

      // Also try unretweet / unlike states
      let likes2 = likes;
      let rts2 = retweets;
      if (!likes2) {
        likes2 = countFromTestId(article, "unlike", ["likes?", "like"]);
      }
      if (!rts2) {
        rts2 = countFromTestId(article, "unretweet", [
          "reposts?",
          "retweets?",
          "repost",
        ]);
      }

      found.push({
        statusId: main.statusId,
        author: main.author,
        text,
        createdAt,
        url: `https://x.com/${main.author}/status/${main.statusId}`,
        likes: likes2,
        retweets: rts2,
        replies,
        views,
        imageUrls: imagesFromArticle(article),
      });
    }
    return found;
  });
}

async function dumpDebug(page, label) {
  try {
    const dir = join(ROOT, "debug");
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${label}.png`), fullPage: false });
    writeFileSync(join(dir, `${label}.html`), await page.content(), "utf8");
    console.log("Debug:", join(dir, `${label}.png`));
  } catch (e) {
    console.warn("debug save failed:", e.message);
  }
}

/**
 * Scroll search results and collect unique tweets with engagement.
 * @param {object} [options]
 * @param {number} [options.maxPosts] - stop once this many unique posts collected
 * @param {boolean} [options.quiet] - less console noise (sampling)
 * @returns {Promise<{posts: object[], fullQuery: string, url: string, partial?: boolean}>}
 */
export async function scrapeSearch(page, query, options = {}) {
  const maxScrolls = options.maxScrolls ?? Number(process.env.MAX_SCROLLS || 500);
  const scrollPauseMs =
    options.scrollPauseMs ?? Number(process.env.SCROLL_PAUSE_MS || 1500);
  const stagnantLimit = options.stagnantLimit ?? 5;
  const maxPosts = options.maxPosts ?? null;
  const quiet = !!options.quiet;
  const log = (...a) => {
    if (!quiet) console.log(...a);
  };

  const { url, fullQuery } = buildSearchUrl(query, { tab: "live" });
  log("Opening search:", fullQuery);
  if (!quiet) log("URL:", url);

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(quiet ? 2500 : 3500);

  await page
    .locator('article[data-testid="tweet"], [data-testid="emptyState"]')
    .first()
    .waitFor({ timeout: quiet ? 15000 : 25000 })
    .catch(() => {});

  let articles = await page.locator('article[data-testid="tweet"]').count();
  log(`Initial tweet articles visible: ${articles}`);

  if (articles === 0) {
    if (!quiet) await dumpDebug(page, "no-tweets-live");
    const top = buildSearchUrl(query, { tab: "top" });
    log("No tweets on Latest — trying Top tab");
    await page.goto(top.url, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await sleep(quiet ? 2500 : 3500);
    articles = await page.locator('article[data-testid="tweet"]').count();
    log(`Top tab tweet articles visible: ${articles}`);
    if (articles === 0 && !quiet) await dumpDebug(page, "no-tweets-top");
  }

  /** @type {Map<string, object>} */
  const byId = new Map();
  let stagnant = 0;
  let partial = false;

  function mergeBatch(batch) {
    for (const item of batch) {
      if (maxPosts != null && byId.size >= maxPosts) break;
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
      if (maxPosts != null && byId.size >= maxPosts) {
        log(`Reached target of ${maxPosts} posts — stopping.`);
        break;
      }

      const batch = await collectFromPage(page);
      const before = byId.size;
      mergeBatch(batch);
      const after = byId.size;
      const gained = after - before;
      const sample = batch[0];
      const engHint = sample
        ? ` e.g. @${sample.author} ♥${sample.likes} ↻${sample.retweets}`
        : "";
      log(
        `Scroll ${i + 1}/${maxScrolls}: +${gained} new (total=${after})${engHint}`
      );

      if (maxPosts != null && byId.size >= maxPosts) {
        log(`Reached target of ${maxPosts} posts — stopping.`);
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
  if (maxPosts != null && posts.length > maxPosts) {
    posts = posts.slice(0, maxPosts);
  }

  return { posts, fullQuery, url, partial };
}
