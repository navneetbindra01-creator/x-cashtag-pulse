import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  extractHandle,
  buildProfileFeedUrl,
  oldestDate,
  reachedDateCutoff,
  filterPostsUntil,
} from "../lib/scrape-profile.js";

describe("extractHandle", () => {
  test("extracts the handle from a full x.com profile URL", () => {
    assert.equal(extractHandle("https://x.com/omshanti08"), "omshanti08");
  });

  test("strips a trailing slash", () => {
    assert.equal(extractHandle("https://x.com/omshanti08/"), "omshanti08");
  });

  test("accepts a legacy twitter.com URL", () => {
    assert.equal(extractHandle("https://twitter.com/omshanti08"), "omshanti08");
  });

  test("strips a leading @", () => {
    assert.equal(extractHandle("@omshanti08"), "omshanti08");
  });

  test("accepts a bare handle", () => {
    assert.equal(extractHandle("omshanti08"), "omshanti08");
  });

  test("strips query strings and lowercases mixed case", () => {
    assert.equal(extractHandle("https://x.com/OmShanti08?lang=en"), "omshanti08");
  });

  test("ignores a trailing profile subpath like /with_replies", () => {
    assert.equal(
      extractHandle("https://x.com/omshanti08/with_replies"),
      "omshanti08"
    );
  });
});

describe("buildProfileFeedUrl", () => {
  test("defaults to the replies-included feed", () => {
    const { url, handle } = buildProfileFeedUrl("https://x.com/omshanti08");
    assert.equal(handle, "omshanti08");
    assert.equal(url, "https://x.com/omshanti08/with_replies");
  });

  test("can target posts-only (no replies) with includeReplies: false", () => {
    const { url } = buildProfileFeedUrl("https://x.com/omshanti08", {
      includeReplies: false,
    });
    assert.equal(url, "https://x.com/omshanti08");
  });
});

describe("oldestDate", () => {
  test("returns the earliest createdAt among the posts", () => {
    const posts = [
      { createdAt: "2024-01-05T00:00:00.000Z" },
      { createdAt: "2023-11-10T00:00:00.000Z" },
      { createdAt: "2024-03-01T00:00:00.000Z" },
    ];
    assert.equal(oldestDate(posts), "2023-11-10T00:00:00.000Z");
  });

  test("returns null for an empty array", () => {
    assert.equal(oldestDate([]), null);
  });

  test("ignores posts with missing or invalid createdAt", () => {
    const posts = [{ createdAt: null }, { createdAt: "not-a-date" }, {}];
    assert.equal(oldestDate(posts), null);
  });
});

describe("reachedDateCutoff", () => {
  test("is true once the oldest collected post is on/before the cutoff", () => {
    const posts = [
      { createdAt: "2024-01-05T00:00:00.000Z" },
      { createdAt: "2023-10-15T00:00:00.000Z" },
    ];
    assert.equal(reachedDateCutoff(posts, "2023-11-01"), true);
  });

  test("is false while every collected post is newer than the cutoff", () => {
    const posts = [
      { createdAt: "2024-01-05T00:00:00.000Z" },
      { createdAt: "2023-12-01T00:00:00.000Z" },
    ];
    assert.equal(reachedDateCutoff(posts, "2023-11-01"), false);
  });

  test("is false when no cutoff is given", () => {
    const posts = [{ createdAt: "2020-01-01T00:00:00.000Z" }];
    assert.equal(reachedDateCutoff(posts, null), false);
  });

  test("is false for an empty post list", () => {
    assert.equal(reachedDateCutoff([], "2023-11-01"), false);
  });
});

describe("filterPostsUntil", () => {
  test("drops posts older than the cutoff date", () => {
    const posts = [
      { statusId: "1", createdAt: "2024-01-05T00:00:00.000Z" },
      { statusId: "2", createdAt: "2023-10-15T00:00:00.000Z" },
      { statusId: "3", createdAt: "2023-11-01T00:00:00.000Z" },
    ];
    const kept = filterPostsUntil(posts, "2023-11-01");
    assert.deepEqual(
      kept.map((p) => p.statusId),
      ["1", "3"]
    );
  });

  test("returns all posts unchanged when no cutoff is given", () => {
    const posts = [
      { statusId: "1", createdAt: "2024-01-05T00:00:00.000Z" },
      { statusId: "2", createdAt: "2023-10-15T00:00:00.000Z" },
    ];
    assert.deepEqual(filterPostsUntil(posts, null), posts);
  });

  test("keeps posts with a missing createdAt rather than dropping data", () => {
    const posts = [{ statusId: "1", createdAt: null }];
    assert.deepEqual(filterPostsUntil(posts, "2023-11-01"), posts);
  });
});
