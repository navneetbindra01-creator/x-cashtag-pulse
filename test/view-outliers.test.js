import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  computeStats,
  flagViewOutliers,
  getOutlierDates,
  buildOutlierMarkerSeries,
} from "../lib/view-outliers.js";

function makePosts(viewsList, opts = {}) {
  return viewsList.map((views, i) => ({
    statusId: String(i),
    author: `user${i}`,
    views,
    createdAt: opts.dates ? opts.dates[i] : undefined,
  }));
}

describe("computeStats", () => {
  test("computes the population mean and standard deviation", () => {
    const { mean, stdDev } = computeStats([2, 4, 4, 4, 5, 5, 7, 9]);
    assert.equal(mean, 5);
    assert.ok(Math.abs(stdDev - 2) < 1e-9);
  });

  test("returns zeros for an empty array", () => {
    assert.deepEqual(computeStats([]), { mean: 0, stdDev: 0 });
  });
});

describe("flagViewOutliers", () => {
  test("flags only the tweet more than 3 standard deviations above the mean", () => {
    const views = [...Array(20).fill(100), 1000];
    const flagged = flagViewOutliers(makePosts(views));

    assert.equal(flagged.length, 21);
    const outliers = flagged.filter((p) => p.isViewOutlier);
    assert.equal(outliers.length, 1);
    assert.equal(outliers[0].views, 1000);
  });

  test("flags nothing when no tweet exceeds 3 standard deviations above the mean", () => {
    const views = [98, 100, 102, 99, 101, 100, 103, 97];
    const flagged = flagViewOutliers(makePosts(views));
    assert.ok(flagged.every((p) => p.isViewOutlier === false));
  });

  test("flags nothing when every tweet has identical views (zero variance)", () => {
    const flagged = flagViewOutliers(makePosts([50, 50, 50, 50]));
    assert.ok(flagged.every((p) => p.isViewOutlier === false));
  });

  test("returns an empty array when there are no posts", () => {
    assert.deepEqual(flagViewOutliers([]), []);
  });

  test("does not mutate the input posts", () => {
    const posts = makePosts([10, 20, 30]);
    const snapshot = structuredClone(posts);
    flagViewOutliers(posts);
    assert.deepEqual(posts, snapshot);
  });

  test("respects a custom threshold", () => {
    const views = [10, 12, 11, 9, 13, 40];
    const strict = flagViewOutliers(makePosts(views), { threshold: 3 });
    const loose = flagViewOutliers(makePosts(views), { threshold: 1 });
    assert.equal(strict.filter((p) => p.isViewOutlier).length, 0);
    assert.ok(loose.filter((p) => p.isViewOutlier).length >= 1);
  });
});

describe("getOutlierDates", () => {
  test("returns the date of a tweet whose views exceed 3 standard deviations above the mean", () => {
    const views = [...Array(20).fill(100), 1000];
    const dates = [
      ...Array(20).fill("2026-01-01T00:00:00.000Z"),
      "2026-02-05T12:00:00.000Z",
    ];
    const posts = makePosts(views, { dates });
    assert.deepEqual(getOutlierDates(posts), ["2026-02-05"]);
  });

  test("dedupes multiple outlier tweets landing on the same date", () => {
    const views = [...Array(50).fill(0), 1000, 1000];
    const dates = [
      ...Array(50).fill("2026-01-01T00:00:00.000Z"),
      "2026-02-05T09:00:00.000Z",
      "2026-02-05T18:00:00.000Z",
    ];
    const posts = makePosts(views, { dates });
    assert.deepEqual(getOutlierDates(posts), ["2026-02-05"]);
  });

  test("returns an empty array when nothing is flagged", () => {
    const posts = makePosts([100, 101, 99], {
      dates: ["2026-01-01", "2026-01-02", "2026-01-03"],
    });
    assert.deepEqual(getOutlierDates(posts), []);
  });
});

describe("buildOutlierMarkerSeries", () => {
  test("places the price value at outlier dates and null elsewhere", () => {
    const dates = ["2026-02-01", "2026-02-02", "2026-02-03"];
    const priceSeries = [60000, 62000, 58000];
    const outlierDates = ["2026-02-02"];
    assert.deepEqual(
      buildOutlierMarkerSeries(dates, priceSeries, outlierDates),
      [null, 62000, null]
    );
  });

  test("returns all nulls when there are no outlier dates", () => {
    const dates = ["2026-02-01", "2026-02-02"];
    const priceSeries = [100, 105];
    assert.deepEqual(
      buildOutlierMarkerSeries(dates, priceSeries, []),
      [null, null]
    );
  });

  test("accepts a Set for outlierDates", () => {
    const dates = ["2026-02-01", "2026-02-02"];
    const priceSeries = [100, 105];
    const set = new Set(["2026-02-01"]);
    assert.deepEqual(buildOutlierMarkerSeries(dates, priceSeries, set), [100, null]);
  });
});
