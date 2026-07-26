/**
 * Search X by cashtag / string (not by account).
 * Collect likes, retweets, authors; build daily timeline; overlay on stock price.
 *
 * Usage:
 *   npm run start-chrome          # Terminal 1 — log into x.com
 *   node search-cashtag.js --symbol WEAT --query "$weat since:2026-01-01 until:2026-07-21 min_faves:50"
 *
 * Env / flags:
 *   --symbol WEAT
 *   --query  full X advanced search
 *   --connect   attach to existing CDP (default if port 9222 up)
 *   --launch    launch Chrome and wait for login
 *   --from-json path  skip scrape; chart existing JSON
 *   CDP_URL, MAX_SCROLLS, SCROLL_PAUSE_MS, PROFILE_DIR
 */

import { writeFileSync, mkdirSync, readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import {
  connectExistingChrome,
  launchChromeSession,
  hasAuthCookie,
  sleep,
} from "./lib/chrome.js";
import { scrapeSearch } from "./lib/scrape-search.js";
import { buildTimeline } from "./lib/timeline.js";
import { fetchDailyPrices, inferDateRange } from "./lib/prices.js";
import { writeHtmlReport } from "./lib/chart.js";
import {
  hasMinFaves,
  withMinFaves,
  estimateMinFaves,
} from "./lib/auto-faves.js";
import { extractImageText, terminateOcr } from "./lib/ocr.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = {
    symbol: process.env.SYMBOL || "WEAT",
    // No min_faves by default → auto threshold from 4 sample windows
    query: process.env.SEARCH_QUERY || "$weat since:2026-01-01 until:2026-07-22",
    connect: false,
    launch: false,
    fromJson: null,
    /** force auto even if min_faves present */
    autoFaves: false,
    /** skip auto even if min_faves missing */
    noAutoFaves: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--symbol" && argv[i + 1]) out.symbol = argv[++i];
    else if (a === "--query" && argv[i + 1]) out.query = argv[++i];
    else if (a === "--connect") out.connect = true;
    else if (a === "--launch") out.launch = true;
    else if (a === "--from-json" && argv[i + 1]) out.fromJson = argv[++i];
    else if (a === "--auto-faves") out.autoFaves = true;
    else if (a === "--no-auto-faves") out.noAutoFaves = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

async function cdpReachable(url = "http://127.0.0.1:9222") {
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/json/version`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function buildReport({
  symbol,
  query,
  posts,
  fullQuery,
  source,
  autoFaves = null,
}) {
  const { daily, summary } = buildTimeline(posts);
  const { since, until } = inferDateRange(posts, query);

  console.log("\n========== TIMELINE ==========");
  console.log(`Posts:              ${summary.postCount}`);
  console.log(`Distinct accounts:  ${summary.distinctAccounts}`);
  console.log(`Total likes:        ${summary.totalLikes}`);
  console.log(`Total reposts:      ${summary.totalRetweets}`);
  console.log(`Range:              ${summary.firstDate} → ${summary.lastDate}`);
  if (summary.peakTweetDay) {
    console.log(
      `Peak tweet day:     ${summary.peakTweetDay.date} (${summary.peakTweetDay.tweetCount} tweets)`
    );
  }
  if (summary.peakEngagementDay) {
    console.log(
      `Peak engagement:    ${summary.peakEngagementDay.date} (${summary.peakEngagementDay.engagement} likes+RTs)`
    );
  }
  if (autoFaves) {
    console.log(
      `Auto min_faves:     ${autoFaves.minFaves}` +
        (autoFaves.rawAverage != null
          ? ` (sample mean ${autoFaves.rawAverage.toFixed(1)} from ${autoFaves.sampleCount} tweets)`
          : " (fallback)")
    );
  }
  console.log("==============================\n");

  console.log(`Fetching ${symbol} prices ${since} → ${until} ...`);
  let prices = [];
  try {
    prices = await fetchDailyPrices(symbol, since, until);
    console.log(`Got ${prices.length} daily bars.`);
  } catch (e) {
    console.warn("Price fetch failed:", e.message);
  }

  const report = {
    symbol: symbol.toUpperCase(),
    query,
    fullQuery: fullQuery || query,
    source,
    scrapedAt: new Date().toISOString(),
    autoFaves: autoFaves
      ? {
          minFaves: autoFaves.minFaves,
          rawAverage: autoFaves.rawAverage,
          sampleCount: autoFaves.sampleCount,
          fallback: autoFaves.fallback,
          windows: autoFaves.windows.map((w) => ({
            label: w.label,
            since: w.since,
            until: w.until,
            count: w.count,
            avgLikes: w.avgLikes,
            likes: w.likes,
          })),
        }
      : null,
    summary,
    daily,
    prices,
    posts,
  };

  const outDir = join(__dirname, "output");
  mkdirSync(outDir, { recursive: true });
  const sym = symbol.toUpperCase();
  const base = `${sym}_${stamp()}`;
  const jsonPath = join(outDir, `${base}.json`);
  const htmlPath = join(outDir, `${base}.html`);

  // One pair per run only (no latest.* / SYMBOL_latest.* duplicates)
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  writeHtmlReport(report, htmlPath);

  console.log("Saved JSON:", jsonPath);
  console.log("Saved HTML:", htmlPath);
  return report;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(`
x-cashtag-pulse — cashtag / string search with engagement vs stock price

  # Explicit threshold
  node search-cashtag.js --symbol WEAT --query '$weat since:2026-01-01 until:2026-07-22 min_faves:50'

  # Auto min_faves (when min_faves is omitted): samples 10 tweets from 4 date windows
  node search-cashtag.js --symbol BTC --query '$btc since:2024-06-01 until:2026-07-23'

  node search-cashtag.js --from-json output/BTC_2026-07-22T….json
  --auto-faves / --no-auto-faves
`);
    process.exit(0);
  }

  // Re-chart from existing JSON
  if (args.fromJson) {
    const path = args.fromJson;
    if (!existsSync(path)) throw new Error(`File not found: ${path}`);
    const data = JSON.parse(readFileSync(path, "utf8"));
    await buildReport({
      symbol: args.symbol || data.symbol || "WEAT",
      query: args.query || data.query || data.fullQuery,
      posts: data.posts || [],
      fullQuery: data.fullQuery || data.query,
      source: "from-json",
    });
    return;
  }

  const cdpUrl = process.env.CDP_URL || "http://127.0.0.1:9222";
  let browser, page, context;

  const useConnect =
    args.connect ||
    (!args.launch && (await cdpReachable(cdpUrl)));

  if (useConnect) {
    ({ browser, page, context } = await connectExistingChrome(cdpUrl));
  } else if (args.launch) {
    ({ browser, page, context } = await launchChromeSession());
  } else {
    console.error("Chrome debug port not reachable.");
    console.error("  Terminal 1: npm run start-chrome  (then log into x.com)");
    console.error("  Terminal 2: node search-cashtag.js --symbol WEAT --query \"...\"");
    console.error("Or: node search-cashtag.js --launch ...");
    process.exit(1);
  }

  try {
    const authed = await hasAuthCookie(context);
    console.log("Auth cookie present:", authed);
    if (!authed) {
      console.warn("Not logged in — open x.com in the debug Chrome and log in, then re-run.");
      await page.goto("https://x.com/home", {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      }).catch(() => {});
      process.exit(2);
    }

    let query = args.query;
    let autoFavesMeta = null;
    const wantAuto =
      !args.noAutoFaves && (args.autoFaves || !hasMinFaves(query));

    if (wantAuto) {
      autoFavesMeta = await estimateMinFaves(page, query, scrapeSearch, {
        perWindow: 10,
      });
      query = withMinFaves(query, autoFavesMeta.minFaves);
      console.log("Main search query:", query);
    }

    const { posts: scraped, fullQuery, partial } = await scrapeSearch(page, query);

    if (scraped.length === 0) {
      console.warn("Zero posts collected. Check query or login.");
    } else if (partial) {
      console.warn(`Partial scrape saved (${scraped.length} posts).`);
    }

    // Checkpoint the scrape before OCR runs — OCR processes untrusted,
    // externally-fetched images one by one over a long loop, so a crash
    // there must not lose the scrape work that already completed.
    const outDir = join(__dirname, "output");
    mkdirSync(outDir, { recursive: true });
    const rawCheckpointPath = join(outDir, `${args.symbol.toUpperCase()}_${stamp()}.raw.json`);
    writeFileSync(rawCheckpointPath, JSON.stringify(scraped, null, 2), "utf8");

    const withImages = scraped.filter((p) => p.imageUrls?.length).length;
    if (withImages > 0) {
      console.log(`Running OCR on ${withImages} tweet(s) with images...`);
    }
    const posts = await extractImageText(scraped);

    await buildReport({
      symbol: args.symbol,
      query,
      posts,
      fullQuery,
      source: partial ? "scrape-partial" : "scrape",
      autoFaves: autoFavesMeta,
    });
  } finally {
    await terminateOcr().catch(() => {});
    // Disconnect Playwright only — do not kill the user's Chrome
    try {
      // Prefer disconnect semantics when available
      if (typeof browser.disconnect === "function") browser.disconnect();
      else await browser.close().catch(() => {});
    } catch {
      /* ignore */
    }
    console.log("Done (Chrome left open).");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
