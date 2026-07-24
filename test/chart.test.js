import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeHtmlReport } from "../lib/chart.js";

test("writeHtmlReport marks the date of a view-count outlier tweet with a brown asterisk", () => {
  const baseline = Array.from({ length: 20 }, (_, i) => ({
    statusId: `base-${i}`,
    author: `user${i}`,
    views: 100,
    likes: 1,
    retweets: 0,
    replies: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    text: "normal tweet",
    url: "https://x.com/x",
  }));
  const outlier = {
    statusId: "outlier-1",
    author: "whale",
    views: 1000,
    likes: 500,
    retweets: 50,
    replies: 10,
    createdAt: "2026-02-05T12:00:00.000Z",
    text: "huge tweet",
    url: "https://x.com/whale",
  };
  const posts = [...baseline, outlier];

  const report = {
    symbol: "TEST",
    query: "$test",
    fullQuery: "$test since:2026-01-01",
    scrapedAt: "2026-07-24T00:00:00.000Z",
    summary: { postCount: posts.length },
    daily: [
      {
        date: "2026-01-01",
        tweetCount: 20,
        distinctAccounts: 20,
        likes: 20,
        retweets: 0,
        engagement: 20,
      },
      {
        date: "2026-02-05",
        tweetCount: 1,
        distinctAccounts: 1,
        likes: 500,
        retweets: 50,
        engagement: 550,
      },
    ],
    prices: [
      { date: "2026-01-01", close: 60000 },
      { date: "2026-02-05", close: 62000 },
    ],
    posts,
  };

  const outPath = join(tmpdir(), `chart-outlier-test-${Date.now()}.html`);
  writeHtmlReport(report, outPath);
  const html = readFileSync(outPath, "utf8");
  unlinkSync(outPath);

  assert.match(html, /View outlier/);
  assert.match(html, /'brown'/);
  assert.match(html, /pointStyle:\s*'star'/);
  // outlierMarkers should carry the outlier date's price (62000) and null for the non-outlier date
  assert.match(html, /const outlierMarkers = \[null,62000\]/);
});
