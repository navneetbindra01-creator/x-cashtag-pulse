# x-cashtag-pulse

Search **X (Twitter) by cashtag / symbol / name** (not by account), measure **likes & reposts**, build a **daily timeline** (tweet count, distinct accounts, engagement), and overlay it on the **underlying stock price chart**.

Sibling of [`x-edge-search`](../x-edge-search) (account analysis / simple search counts). This project focuses on **string search → engagement timeline → price**.

## Setup

```powershell
cd C:\Users\bindran\x-cashtag-pulse
npm install
```

## Every run

**Terminal 1 — start Chrome (manual login):**

```powershell
cd C:\Users\bindran\x-cashtag-pulse
npm run start-chrome
```

Log into **x.com** in that window (reuses `x-edge-search` profile if present).

**Terminal 2 — search + chart:**

```powershell
cd C:\Users\bindran\x-cashtag-pulse
# PowerShell: use SINGLE quotes so $weat is not treated as a variable
node search-cashtag.js --symbol WEAT --query '$weat since:2026-01-01 until:2026-07-21 min_faves:50'
```

Open the timestamped HTML under `output/` printed at the end of the run (e.g. `BTC_2026-07-22T10-37-04-606Z.html`).

### Rebuild chart only

```powershell
node chart-from-json.js output\BTC_2026-07-22T….json
```

## What you get

| Output | Contents |
|--------|----------|
| `output/<SYMBOL>_<timestamp>.json` | One report per run (posts, timeline, prices) |
| `output/<SYMBOL>_<timestamp>.html` | Matching interactive chart |

**Per tweet:** author, text, likes, reposts, replies, views, timestamp  
**Daily timeline:** tweet count, distinct accounts, total likes, total reposts  
**Chart:** stock close vs tweet/account volume vs engagement

### Example: $BTC — Feb 5, 2026 volatility spike

Run: `node search-cashtag.js --symbol BTC --query '$btc since:2026-01-01 until:2026-07-21 min_faves:2000'`

**Price vs tweet volume vs engagement:**

![BTC price, tweet volume, and engagement — spike on 2026-02-05](docs/btc-main-chart.png)

**Daily likes + reposts vs price:**

![BTC daily engagement vs price — spike on 2026-02-05](docs/btc-engagement-chart.png)

On **2026-02-05**, BTC dropped sharply intraday (open ~$73.0k → low ~$62.4k) while cashtag activity spiked to **26 tweets** and **127,879** likes+reposts for the day — both the peak tweet-volume day and peak engagement day in this run, roughly 3–5x the surrounding baseline. The tweet/engagement spike lines up directly with the price break shown above.

## Query tips (X advanced search)

```
$weat since:2026-01-01 until:2026-07-22 min_faves:50
$btc since:2024-06-01 until:2026-07-23
"Teucrium Wheat" OR $weat since:2026-01-01
```

### Auto `min_faves`

If the query has **no** `min_faves:…`, the tool estimates one before the main scrape:

1. Take the base terms (cashtag etc., stripping any `since`/`until`/`min_faves`)
2. Sample up to **10 tweets** from each of **4 windows** (relative to today), each with **`min_faves:2`** so zero-like tweets never enter the average:
   - last 30 days  
   - 180d → 90d ago  
   - 360d → 250d ago  
   - 500d → 400d ago  
3. Mean likes across all samples → rounded threshold → inject `min_faves:N`

Override anytime with an explicit `min_faves:N`, or flags `--auto-faves` / `--no-auto-faves`.  
The chosen value and per-window sample stats are stored in the JSON under `autoFaves`.

| Operator | Meaning |
|----------|---------|
| `$TICKER` | Cashtag |
| `since:YYYY-MM-DD` | From date |
| `until:YYYY-MM-DD` | **Exclusive** end on X — use **tomorrow** to include today, or omit `until` for “through now” |
| `min_faves:N` | Minimum likes (omit to auto) |
| `min_retweets:N` | Minimum reposts |

**Include today:** either omit `until` (`$weat since:2026-01-01`) or set `until` to tomorrow (`until:2026-07-23` when today is 2026-07-22).

## Env vars

| Var | Default | Role |
|-----|---------|------|
| `SEARCH_QUERY` | (see CLI) | Full X query |
| `SYMBOL` | `WEAT` | Yahoo Finance symbol |
| `MAX_SCROLLS` | `100` | Timeline scroll depth |
| `SCROLL_PAUSE_MS` | `1500` | Pause between scrolls |
| `CDP_URL` | `http://127.0.0.1:9222` | Chrome debug |
| `PROFILE_DIR` | shared x-edge-search or local | Chrome profile |

## Architecture

```
search-cashtag.js
  → Chrome CDP (Playwright attach only)
  → lib/scrape-search.js   collect tweets + engagement
  → lib/timeline.js        daily aggregates
  → lib/prices.js          Yahoo daily bars
  → lib/chart.js           HTML + Chart.js report
```

Counts are from posts **loaded while scrolling** — treat as a lower bound if the feed was still growing.

## Example (WEAT)

```powershell
# Single quotes required in PowerShell (otherwise $weat expands to empty)
node search-cashtag.js --symbol WEAT --query '$weat since:2026-01-01 until:2026-07-21 min_faves:50'
# or use the default query:
node search-cashtag.js --symbol WEAT
```
