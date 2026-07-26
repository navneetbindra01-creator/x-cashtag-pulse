/**
 * Scrape an X account's own profile feed (posts + replies) — not a keyword
 * search — stopping once collected tweets reach a cutoff date.
 *
 * Usage:
 *   npm run start-chrome          # Terminal 1 — log into x.com
 *   node scrape-account.js --account https://x.com/omshanti08 --until 2023-11-01
 *
 * Flags:
 *   --account     profile URL, bare handle, or @handle
 *   --until       stop once collected tweets reach this date (default 2023-11-01)
 *   --no-replies  posts only, skip replies (default includes replies)
 *   --connect     attach to existing CDP (default if port 9222 up)
 *   --launch      launch Chrome and wait for login
 *   CDP_URL, MAX_SCROLLS, SCROLL_PAUSE_MS, PROFILE_DIR
 */

import { writeFileSync, mkdirSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import {
  connectExistingChrome,
  launchChromeSession,
  hasAuthCookie,
} from "./lib/chrome.js";
import { scrapeProfileFeed } from "./lib/scrape-profile.js";
import { buildTimeline } from "./lib/timeline.js";
import { writeHtmlReport } from "./lib/chart.js";
import { extractImageText, terminateOcr } from "./lib/ocr.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = {
    account: process.env.ACCOUNT || "",
    untilDate: process.env.UNTIL_DATE || "2023-11-01",
    includeReplies: true,
    connect: false,
    launch: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--account" && argv[i + 1]) out.account = argv[++i];
    else if (a === "--until" && argv[i + 1]) out.untilDate = argv[++i];
    else if (a === "--no-replies") out.includeReplies = false;
    else if (a === "--connect") out.connect = true;
    else if (a === "--launch") out.launch = true;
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

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || !args.account) {
    console.log(`
x-cashtag-pulse — scrape an account's own feed (posts + replies)

  node scrape-account.js --account https://x.com/omshanti08 --until 2023-11-01
  node scrape-account.js --account omshanti08 --no-replies
`);
    process.exit(args.help ? 0 : 1);
  }

  const cdpUrl = process.env.CDP_URL || "http://127.0.0.1:9222";
  let browser, page, context;

  const useConnect = args.connect || (!args.launch && (await cdpReachable(cdpUrl)));
  if (useConnect) {
    ({ browser, page, context } = await connectExistingChrome(cdpUrl));
  } else if (args.launch) {
    ({ browser, page, context } = await launchChromeSession());
  } else {
    console.error("Chrome debug port not reachable.");
    console.error("  Terminal 1: npm run start-chrome  (then log into x.com)");
    console.error('  Terminal 2: node scrape-account.js --account "..."');
    process.exit(1);
  }

  try {
    const authed = await hasAuthCookie(context);
    console.log("Auth cookie present:", authed);
    if (!authed) {
      console.warn(
        "Not logged in — open x.com in the debug Chrome and log in, then re-run."
      );
      await page
        .goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 60000 })
        .catch(() => {});
      process.exit(2);
    }

    const { posts: scraped, handle, partial, reachedCutoff } = await scrapeProfileFeed(
      page,
      args.account,
      { untilDate: args.untilDate, includeReplies: args.includeReplies }
    );

    if (scraped.length === 0) {
      console.warn("Zero posts collected. Check the account or login.");
    } else if (partial) {
      console.warn(`Partial scrape saved (${scraped.length} posts).`);
    }

    const outDir = join(__dirname, "output");
    mkdirSync(outDir, { recursive: true });
    const base = `${handle}_${stamp()}`;
    const jsonPath = join(outDir, `${base}.json`);
    const htmlPath = join(outDir, `${base}.html`);
    const rawCheckpointPath = join(outDir, `${base}.raw.json`);

    // Checkpoint the scrape before OCR runs — OCR processes untrusted,
    // externally-fetched images one by one over a long loop, so a crash
    // there (corrupt/degenerate image, network hiccup, etc.) must not lose
    // the scroll/scrape work that already completed.
    writeFileSync(rawCheckpointPath, JSON.stringify(scraped, null, 2), "utf8");

    const withImages = scraped.filter((p) => p.imageUrls?.length).length;
    if (withImages > 0) {
      console.log(`Running OCR on ${withImages} tweet(s) with images...`);
    }
    const posts = await extractImageText(scraped);
    console.log(
      reachedCutoff
        ? `Reached cutoff date ${args.untilDate}.`
        : `Stopped before reaching cutoff date ${args.untilDate} (feed exhausted or scroll limit hit).`
    );

    const { daily, summary } = buildTimeline(posts);
    console.log("\n========== TIMELINE ==========");
    console.log(`Posts:              ${summary.postCount}`);
    console.log(`Distinct accounts:  ${summary.distinctAccounts}`);
    console.log(`Total likes:        ${summary.totalLikes}`);
    console.log(`Total reposts:      ${summary.totalRetweets}`);
    console.log(`Range:              ${summary.firstDate} → ${summary.lastDate}`);
    console.log("==============================\n");

    const report = {
      symbol: handle.toUpperCase(),
      query: `from:${handle}${args.includeReplies ? "" : " -filter:replies"}`,
      fullQuery: `Profile feed: https://x.com/${handle}${args.includeReplies ? "/with_replies" : ""}`,
      source: partial ? "profile-scrape-partial" : "profile-scrape",
      scrapedAt: new Date().toISOString(),
      untilDate: args.untilDate,
      reachedCutoff,
      summary,
      daily,
      prices: [],
      posts,
    };

    writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
    writeHtmlReport(report, htmlPath);

    console.log("Saved JSON:", jsonPath);
    console.log("Saved HTML:", htmlPath);
  } finally {
    await terminateOcr().catch(() => {});
    try {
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
