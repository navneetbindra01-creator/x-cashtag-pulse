/**
 * Rebuild HTML chart from a saved JSON report (re-fetches prices).
 *
 *   node chart-from-json.js output/BTC_2026-07-22T….json
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { buildTimeline } from "./lib/timeline.js";
import { fetchDailyPrices, inferDateRange } from "./lib/prices.js";
import { writeHtmlReport } from "./lib/chart.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function main() {
  const path = process.argv[2];
  if (!path) {
    console.error("Usage: node chart-from-json.js <path/to/report.json>");
    process.exit(1);
  }
  if (!existsSync(path)) {
    console.error("No JSON at", path);
    process.exit(1);
  }
  const data = JSON.parse(readFileSync(path, "utf8"));
  const posts = data.posts || [];
  const symbol = (data.symbol || "WEAT").toUpperCase();
  const query = data.fullQuery || data.query || "";

  const { daily, summary } = buildTimeline(posts);
  const { since, until } = inferDateRange(posts, query);

  console.log(`Rebuilding chart for ${symbol} (${posts.length} posts)...`);
  let prices = data.prices || [];
  try {
    prices = await fetchDailyPrices(symbol, since, until);
    console.log(`Fetched ${prices.length} price bars.`);
  } catch (e) {
    console.warn("Price refresh failed, using cached:", e.message);
  }

  const report = {
    ...data,
    symbol,
    query: data.query || query,
    fullQuery: query,
    scrapedAt: data.scrapedAt || new Date().toISOString(),
    rebuiltAt: new Date().toISOString(),
    summary,
    daily,
    prices,
    posts,
  };

  const outDir = join(__dirname, "output");
  mkdirSync(outDir, { recursive: true });
  const base = `${symbol}_${stamp()}`;
  const jsonPath = join(outDir, `${base}.json`);
  const htmlPath = join(outDir, `${base}.html`);

  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  writeHtmlReport(report, htmlPath);
  console.log("Saved JSON:", jsonPath);
  console.log("Saved HTML:", htmlPath);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
