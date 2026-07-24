/**
 * Fetch daily OHLCV from Yahoo Finance chart API (no API key).
 */

/** Map cashtag-style symbols to Yahoo tickers when needed. */
export const YAHOO_SYMBOL_MAP = {
  CL: "CL=F",
  GC: "GC=F",
  SI: "SI=F",
  HG: "HG=F",
  NG: "NG=F",
  ZW: "ZW=F",
  ZC: "ZC=F",
  ZS: "ZS=F",
  ES: "ES=F",
  NQ: "NQ=F",
  BTC: "BTC-USD",
  ETH: "ETH-USD",
  // Teucrium / commodity ETF aliases (Yahoo ticker differs from cashtag)
  WHEAT: "WEAT",
  CORN: "CORN", // same on Yahoo; listed for clarity
  // Energy / oil aliases
  CRUDE: "CL=F",
  BRENT: "BZ=F",
  OIL: "OIL", // iPath S&P GSCI Crude Oil ETN
};

export function toYahooSymbol(symbol) {
  const s = String(symbol || "").toUpperCase().trim();
  return YAHOO_SYMBOL_MAP[s] || s;
}

/**
 * @param {string} symbol - e.g. WEAT or CL (futures mapped to CL=F)
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD (exclusive-ish; pad +1 day)
 * @returns {Promise<{date: string, open: number, high: number, low: number, close: number, volume: number}[]>}
 */
export async function fetchDailyPrices(symbol, startDate, endDate) {
  const yahooSymbol = toYahooSymbol(symbol);
  const start = Math.floor(new Date(startDate + "T00:00:00Z").getTime() / 1000);
  // Yahoo end is exclusive; add 2 days buffer
  const endMs = new Date(endDate + "T00:00:00Z").getTime() + 2 * 86400000;
  const end = Math.floor(endMs / 1000);

  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}` +
    `?period1=${start}&period2=${end}&interval=1d&events=history&includeAdjustedClose=true`;

  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(
      `Yahoo Finance ${res.status} for ${yahooSymbol}: ${await res.text().catch(() => "")}`
    );
  }

  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) {
    const err = json?.chart?.error?.description || "no chart result";
    throw new Error(`Yahoo Finance empty for ${yahooSymbol}: ${err}`);
  }

  const timestamps = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const adj = result.indicators?.adjclose?.[0]?.adjclose;

  const rows = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = adj?.[i] ?? q.close?.[i];
    if (close == null || Number.isNaN(close)) continue;
    const d = new Date(timestamps[i] * 1000);
    const date = d.toISOString().slice(0, 10);
    rows.push({
      date,
      open: q.open?.[i] ?? null,
      high: q.high?.[i] ?? null,
      low: q.low?.[i] ?? null,
      close: Number(close),
      volume: q.volume?.[i] ?? null,
    });
  }

  // Ensure today's date appears when Yahoo has a live/intraday quote but
  // the daily history bar is not published yet (common before session settle).
  const today = todayUTC();
  const hasToday = rows.some((r) => r.date === today);
  if (!hasToday && endDate >= today) {
    const live = await fetchLiveQuote(yahooSymbol);
    if (live != null) {
      rows.push({
        date: today,
        open: live,
        high: live,
        low: live,
        close: live,
        volume: null,
      });
    }
  }
  return rows;
}

/** Best-effort last/regular market price for a Yahoo symbol. */
async function fetchLiveQuote(yahooSymbol) {
  try {
    const url =
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}` +
      `?range=1d&interval=1m`;
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const meta = json?.chart?.result?.[0]?.meta;
    const px = meta?.regularMarketPrice ?? meta?.previousClose;
    if (px == null || Number.isNaN(Number(px))) return null;
    return Number(px);
  } catch {
    return null;
  }
}

/** YYYY-MM-DD in UTC for "today". */
export function todayUTC(now = new Date()) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  )
    .toISOString()
    .slice(0, 10);
}

/**
 * X `until:YYYY-MM-DD` is exclusive. For an inclusive end day, use the next day.
 * e.g. through 2026-07-22 → until:2026-07-23
 */
export function xUntilExclusive(inclusiveEndDate) {
  const d = new Date(inclusiveEndDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Infer price range from posts + optional explicit since/until in query.
 * Always extends the end to at least today so charts include "now".
 * If query has X-style exclusive until, treat the last included day as until-1
 * for post bounds, but price fetch still runs through today.
 */
export function inferDateRange(posts, query = "") {
  let since = null;
  let until = null;
  const sm = String(query).match(/since:(\d{4}-\d{2}-\d{2})/i);
  const um = String(query).match(/until:(\d{4}-\d{2}-\d{2})/i);
  if (sm) since = sm[1];
  // X until is exclusive — last included calendar day is the day before
  if (um) {
    const exclusive = um[1];
    const d = new Date(exclusive + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    until = d.toISOString().slice(0, 10);
  }

  for (const p of posts) {
    if (!p.createdAt) continue;
    const day = new Date(p.createdAt).toISOString().slice(0, 10);
    if (!since || day < since) since = day;
    if (!until || day > until) until = day;
  }

  const today = todayUTC();
  if (!since) {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 180);
    since = d.toISOString().slice(0, 10);
  }
  // Always include through today on the price axis (even if no posts today)
  if (!until || until < today) until = today;
  return { since, until };
}
