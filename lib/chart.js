/**
 * Generate a self-contained HTML report:
 * - Stock price (line)
 * - Daily tweet count + distinct accounts (bars)
 * - Daily likes + retweets (bars)
 * - Tweet detail table
 * - Pie chart: tweets per contributing account
 */
import { writeFileSync, mkdirSync } from "fs";
import { dirname } from "path";
import {
  flagViewOutliers,
  getOutlierDates,
  buildOutlierMarkerSeries,
} from "./view-outliers.js";
import { combinedTweetText } from "./ocr.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Price axis bounds adapted to the series (not forced to 0).
 * Example: prices 20–26 → roughly 15–30 (padding + nice ticks).
 * High-priced names (e.g. USO 68–153) stay near the data, not 0–200.
 * @param {(number|null|undefined)[]} values
 * @returns {{ min: number, max: number }}
 */
export function priceScaleBounds(values) {
  const nums = values
    .filter((v) => v != null && Number.isFinite(Number(v)))
    .map(Number);
  if (!nums.length) return { min: 0, max: 1 };

  const seriesMin = Math.min(...nums);
  const seriesMax = Math.max(...nums);
  let lo = seriesMin;
  let hi = seriesMax;

  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  } else {
    // Headroom proportional to range; more pad on tight ranges, less on wide ones
    const span = hi - lo;
    const padFrac = span / ((seriesMin + seriesMax) / 2) < 0.35 ? 0.45 : 0.18;
    const pad = span * padFrac;
    lo -= pad;
    hi += pad;
  }

  if (seriesMin >= 0 && lo < 0) lo = 0;

  function niceStep(span) {
    // Aim for ~6 ticks so wide ranges (USO) get finer steps than 50
    const rough = (span || 1) / 6;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const residual = rough / mag;
    if (residual <= 1) return mag;
    if (residual <= 2.5) return 2 * mag;
    if (residual <= 5) return 5 * mag;
    return 10 * mag;
  }

  const step = niceStep(hi - lo);
  let min = Math.floor(lo / step) * step;
  let max = Math.ceil(hi / step) * step;

  // Don't pin axis to 0 when the instrument never traded near zero
  if (seriesMin > 0 && min < seriesMin * 0.55) {
    const target = Math.min(lo, seriesMin * 0.85);
    min = Math.floor(target / step) * step;
    if (min < seriesMin * 0.55) {
      const step2 = step / 2 || step;
      min = Math.floor(target / step2) * step2;
    }
  }

  if (seriesMin >= 0 && min < 0) min = 0;
  if (max <= min) max = min + step;

  return { min, max };
}

/**
 * @param {object} report - full analysis payload
 * @param {string} outPath - .html path
 */
export function writeHtmlReport(report, outPath) {
  const {
    symbol,
    query,
    fullQuery,
    scrapedAt,
    summary,
    daily = [],
    prices = [],
    posts = [],
  } = report;

  // Align dates for dual-axis chart
  const priceByDate = new Map(prices.map((p) => [p.date, p.close]));
  const dayByDate = new Map(daily.map((d) => [d.date, d]));

  const allDates = [
    ...new Set([
      ...prices.map((p) => p.date),
      ...daily.map((d) => d.date),
    ]),
  ].sort();

  const chartDates = allDates;
  const priceSeries = chartDates.map((d) =>
    priceByDate.has(d) ? priceByDate.get(d) : null
  );
  const tweetSeries = chartDates.map((d) => dayByDate.get(d)?.tweetCount || 0);
  const accountSeries = chartDates.map(
    (d) => dayByDate.get(d)?.distinctAccounts || 0
  );
  const likesSeries = chartDates.map((d) => dayByDate.get(d)?.likes || 0);
  const rtSeries = chartDates.map((d) => dayByDate.get(d)?.retweets || 0);
  const engSeries = chartDates.map((d) => dayByDate.get(d)?.engagement || 0);

  // Scale price axis to the data (e.g. 20–26 → 15–30), not 0 → max
  const { min: priceMin, max: priceMax } = priceScaleBounds(priceSeries);

  // Dates with a tweet whose view count is a >3 std-dev outlier — marked on
  // the price chart with a brown asterisk.
  const outlierDates = getOutlierDates(posts);
  const outlierMarkers = buildOutlierMarkerSeries(
    chartDates,
    priceSeries,
    outlierDates
  );

  // Account → tweet counts (for pie chart at bottom of report)
  const accountCounts = new Map();
  for (const p of posts) {
    const a = (p.author || "unknown").toLowerCase();
    accountCounts.set(a, (accountCounts.get(a) || 0) + 1);
  }
  const accountRanked = [...accountCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const pieLabels = accountRanked.map(([a]) => `@${a}`);
  const pieValues = accountRanked.map(([, n]) => n);
  // Distinct colors cycled for each account slice
  const pieColors = accountRanked.map((_, i) => {
    const hue = Math.round((i * 137.508) % 360); // golden-angle spacing
    return `hsl(${hue} 65% 52%)`;
  });

  const tweetRows = flagViewOutliers(posts)
    .sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return tb - ta;
    })
    .map((p) => {
      const day = p.createdAt
        ? new Date(p.createdAt).toISOString().slice(0, 10)
        : "";
      const px = day && priceByDate.has(day) ? priceByDate.get(day) : null;
      const rowClass = p.isViewOutlier ? ' class="view-outlier-row"' : "";
      return `
      <tr${rowClass}>
        <td>${esc(day)}</td>
        <td><a href="${esc(p.url)}" target="_blank" rel="noopener">@${esc(p.author)}</a></td>
        <td class="num">${p.likes ?? 0}</td>
        <td class="num">${p.retweets ?? 0}</td>
        <td class="num">${p.replies ?? 0}</td>
        <td class="num">${p.views ?? 0}</td>
        <td class="num">${px != null ? px.toFixed(2) : "—"}</td>
        <td class="text">${esc(combinedTweetText(p).slice(0, 300))}</td>
      </tr>`;
    })
    .join("\n");

  const dailyRows = daily
    .map(
      (d) => `
      <tr>
        <td>${esc(d.date)}</td>
        <td class="num">${d.tweetCount}</td>
        <td class="num">${d.distinctAccounts}</td>
        <td class="num">${d.likes}</td>
        <td class="num">${d.retweets}</td>
        <td class="num">${d.engagement}</td>
        <td class="num">${priceByDate.has(d.date) ? priceByDate.get(d.date).toFixed(2) : "—"}</td>
      </tr>`
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(symbol)} — X engagement vs price</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
<style>
  :root {
    --bg: #0f1419;
    --panel: #1a2332;
    --text: #e7e9ea;
    --muted: #8b98a5;
    --accent: #1d9bf0;
    --price: #f7b731;
    --likes: #f91880;
    --rts: #00ba7c;
    --tweets: #7856ff;
    --border: #2f3336;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px;
    font-family: "Segoe UI", system-ui, sans-serif;
    background: var(--bg); color: var(--text);
    line-height: 1.45;
  }
  h1 { font-size: 1.5rem; margin: 0 0 4px; }
  h2 { font-size: 1.1rem; margin: 28px 0 12px; color: var(--accent); }
  .sub { color: var(--muted); font-size: 0.9rem; margin-bottom: 20px; }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 12px;
    margin-bottom: 24px;
  }
  .stat {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px 16px;
  }
  .stat .label { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; }
  .stat .value { font-size: 1.4rem; font-weight: 700; margin-top: 4px; }
  .chart-wrap {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    margin-bottom: 16px;
    position: relative;
    height: 380px;
  }
  .chart-wrap.tall { height: 320px; }
  .chart-wrap.pie {
    height: auto;
    min-height: 420px;
    max-width: 720px;
    margin-left: auto;
    margin-right: auto;
  }
  .chart-wrap.pie canvas { max-height: 520px; }
  .pie-note { color: var(--muted); font-size: 0.85rem; margin: -4px 0 12px; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    background: var(--panel);
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--border);
  }
  th, td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  th { color: var(--muted); font-weight: 600; font-size: 0.75rem; text-transform: uppercase; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td.text { color: var(--muted); max-width: 360px; white-space: pre-wrap; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .query {
    font-family: ui-monospace, Consolas, monospace;
    background: #0004;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.85rem;
  }
  tr.view-outlier-row td {
    color: orange;
    font-weight: bold;
  }
  tr.view-outlier-row td a {
    color: orange;
  }
</style>
</head>
<body>
  <h1>$${esc(symbol)} — X cashtag pulse</h1>
  <div class="sub">
    Query: <span class="query">${esc(fullQuery || query)}</span><br/>
    Scraped: ${esc(scrapedAt || "")} · Posts loaded are a lower bound if the feed was still growing.
  </div>

  <div class="stats">
    <div class="stat"><div class="label">Tweets</div><div class="value">${summary?.postCount ?? 0}</div></div>
    <div class="stat"><div class="label">Accounts</div><div class="value">${summary?.distinctAccounts ?? 0}</div></div>
    <div class="stat"><div class="label">Total likes</div><div class="value">${(summary?.totalLikes ?? 0).toLocaleString()}</div></div>
    <div class="stat"><div class="label">Total reposts</div><div class="value">${(summary?.totalRetweets ?? 0).toLocaleString()}</div></div>
    <div class="stat"><div class="label">Days with posts</div><div class="value">${summary?.dayCount ?? 0}</div></div>
    <div class="stat"><div class="label">Price points</div><div class="value">${prices.length}</div></div>
  </div>

  <h2>Price + tweet volume + engagement</h2>
  <div class="chart-wrap">
    <canvas id="mainChart"></canvas>
  </div>

  <h2>Daily engagement (likes &amp; reposts)</h2>
  <div class="chart-wrap tall">
    <canvas id="engChart"></canvas>
  </div>

  <h2>Daily timeline</h2>
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Tweets</th>
        <th>Accounts</th>
        <th>Likes</th>
        <th>Reposts</th>
        <th>Engagement</th>
        <th>${esc(symbol)} close</th>
      </tr>
    </thead>
    <tbody>
      ${dailyRows || "<tr><td colspan='7'>No daily data</td></tr>"}
    </tbody>
  </table>

  <h2>Tweets (likes &amp; reposts per post)</h2>
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Account</th>
        <th>Likes</th>
        <th>Reposts</th>
        <th>Replies</th>
        <th>Views</th>
        <th>${esc(symbol)}</th>
        <th>Text</th>
      </tr>
    </thead>
    <tbody>
      ${tweetRows || "<tr><td colspan='8'>No tweets</td></tr>"}
    </tbody>
  </table>

  <h2>Contributing accounts (tweets per account)</h2>
  <p class="pie-note">${accountRanked.length} account${accountRanked.length === 1 ? "" : "s"} · slice size = tweet count</p>
  <div class="chart-wrap pie">
    <canvas id="accountPie"></canvas>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Account</th>
        <th>Tweets</th>
        <th>Share</th>
      </tr>
    </thead>
    <tbody>
      ${
        accountRanked.length
          ? accountRanked
              .map(([a, n], i) => {
                const share =
                  posts.length > 0
                    ? ((100 * n) / posts.length).toFixed(1)
                    : "0.0";
                return `<tr>
        <td class="num">${i + 1}</td>
        <td><a href="https://x.com/${esc(a)}" target="_blank" rel="noopener">@${esc(a)}</a></td>
        <td class="num">${n}</td>
        <td class="num">${share}%</td>
      </tr>`;
              })
              .join("\n")
          : "<tr><td colspan='4'>No accounts</td></tr>"
      }
    </tbody>
  </table>

<script>
const labels = ${JSON.stringify(chartDates)};
const price = ${JSON.stringify(priceSeries)};
const tweets = ${JSON.stringify(tweetSeries)};
const accounts = ${JSON.stringify(accountSeries)};
const likes = ${JSON.stringify(likesSeries)};
const retweets = ${JSON.stringify(rtSeries)};
const engagement = ${JSON.stringify(engSeries)};
const priceMin = ${JSON.stringify(priceMin)};
const priceMax = ${JSON.stringify(priceMax)};
const outlierMarkers = ${JSON.stringify(outlierMarkers)};
const pieLabels = ${JSON.stringify(pieLabels)};
const pieValues = ${JSON.stringify(pieValues)};
const pieColors = ${JSON.stringify(pieColors)};

const commonOpts = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { labels: { color: '#e7e9ea' } },
    tooltip: {
      callbacks: {
        label: (ctx) => {
          const v = ctx.parsed.y;
          if (v == null) return ctx.dataset.label + ': —';
          return ctx.dataset.label + ': ' + (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v);
        }
      }
    }
  },
  scales: {
    x: {
      ticks: { color: '#8b98a5', maxRotation: 45, minRotation: 0, autoSkip: true, maxTicksLimit: 16 },
      grid: { color: '#2f3336' }
    }
  }
};

new Chart(document.getElementById('mainChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [
      {
        type: 'line',
        label: '${esc(symbol)} close',
        data: price,
        yAxisID: 'yPrice',
        borderColor: '#f7b731',
        backgroundColor: 'rgba(247,183,49,0.12)',
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.15,
        spanGaps: true,
        order: 0
      },
      {
        type: 'bar',
        label: 'Tweets',
        data: tweets,
        yAxisID: 'yVol',
        backgroundColor: 'rgba(120,86,255,0.55)',
        borderRadius: 2,
        order: 2
      },
      {
        type: 'bar',
        label: 'Accounts',
        data: accounts,
        yAxisID: 'yVol',
        backgroundColor: 'rgba(0,186,124,0.55)',
        borderRadius: 2,
        order: 3
      },
      {
        type: 'line',
        label: 'Engagement (likes+RTs)',
        data: engagement,
        yAxisID: 'yEng',
        borderColor: '#f91880',
        backgroundColor: 'transparent',
        borderWidth: 1.5,
        borderDash: [4, 3],
        pointRadius: 2,
        tension: 0.2,
        order: 1
      },
      {
        type: 'line',
        label: 'View outlier (>3 SD)',
        data: outlierMarkers,
        yAxisID: 'yPrice',
        showLine: false,
        spanGaps: false,
        pointStyle: 'star',
        pointRadius: 9,
        pointHoverRadius: 11,
        borderColor: 'brown',
        backgroundColor: 'brown',
        order: -1
      }
    ]
  },
  options: {
    ...commonOpts,
    scales: {
      ...commonOpts.scales,
      yPrice: {
        type: 'linear',
        position: 'left',
        min: priceMin,
        max: priceMax,
        beginAtZero: false,
        title: { display: true, text: 'Price', color: '#f7b731' },
        ticks: { color: '#f7b731' },
        grid: { color: '#2f3336' }
      },
      yVol: {
        type: 'linear',
        position: 'right',
        title: { display: true, text: 'Tweets / accounts', color: '#7856ff' },
        ticks: { color: '#7856ff', precision: 0 },
        grid: { drawOnChartArea: false },
        beginAtZero: true
      },
      yEng: {
        type: 'linear',
        position: 'right',
        offset: true,
        title: { display: true, text: 'Engagement', color: '#f91880' },
        ticks: { color: '#f91880' },
        grid: { drawOnChartArea: false },
        beginAtZero: true
      }
    }
  }
});

new Chart(document.getElementById('engChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [
      {
        label: 'Likes',
        data: likes,
        backgroundColor: 'rgba(249,24,128,0.65)',
        borderRadius: 2,
        stack: 'eng'
      },
      {
        label: 'Reposts',
        data: retweets,
        backgroundColor: 'rgba(0,186,124,0.65)',
        borderRadius: 2,
        stack: 'eng'
      },
      {
        type: 'line',
        label: '${esc(symbol)} close',
        data: price,
        yAxisID: 'yPrice',
        borderColor: '#f7b731',
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.15,
        spanGaps: true
      }
    ]
  },
  options: {
    ...commonOpts,
    scales: {
      ...commonOpts.scales,
      x: { ...commonOpts.scales.x, stacked: true },
      y: {
        stacked: true,
        position: 'left',
        title: { display: true, text: 'Likes + reposts', color: '#e7e9ea' },
        ticks: { color: '#8b98a5' },
        grid: { color: '#2f3336' },
        beginAtZero: true
      },
      yPrice: {
        type: 'linear',
        position: 'right',
        min: priceMin,
        max: priceMax,
        beginAtZero: false,
        title: { display: true, text: 'Price', color: '#f7b731' },
        ticks: { color: '#f7b731' },
        grid: { drawOnChartArea: false }
      }
    }
  }
});

new Chart(document.getElementById('accountPie'), {
  type: 'pie',
  data: {
    labels: pieLabels,
    datasets: [{
      label: 'Tweets',
      data: pieValues,
      backgroundColor: pieColors,
      borderColor: '#0f1419',
      borderWidth: 1
    }]
  },
  options: {
    responsive: true,
    maintainAspectRatio: true,
    color: '#ffffff',
    plugins: {
      legend: {
        position: 'right',
        labels: {
          color: '#ffffff',
          boxWidth: 12,
          font: { size: 11, color: '#ffffff' },
          generateLabels: (chart) => {
            const data = chart.data;
            if (!data.labels?.length) return [];
            const total = data.datasets[0].data.reduce((a, b) => a + b, 0) || 1;
            return data.labels.map((label, i) => {
              const v = data.datasets[0].data[i];
              const pct = ((100 * v) / total).toFixed(1);
              return {
                text: label + ' — ' + v + ' (' + pct + '%)',
                fillStyle: data.datasets[0].backgroundColor[i],
                strokeStyle: '#0f1419',
                fontColor: '#ffffff',
                color: '#ffffff',
                lineWidth: 1,
                hidden: false,
                index: i
              };
            });
          }
        }
      },
      tooltip: {
        titleColor: '#ffffff',
        bodyColor: '#ffffff',
        callbacks: {
          label: (ctx) => {
            const v = ctx.parsed;
            const total = ctx.dataset.data.reduce((a, b) => a + b, 0) || 1;
            const pct = ((100 * v) / total).toFixed(1);
            return ctx.label + ': ' + v + ' tweets (' + pct + '%)';
          }
        }
      }
    }
  }
});
</script>
</body>
</html>`;

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, "utf8");
  return outPath;
}
