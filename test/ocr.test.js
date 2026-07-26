import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  needsOcr,
  mergeImageText,
  combinedTweetText,
  toLargeImageUrl,
} from "../lib/ocr.js";

describe("needsOcr", () => {
  test("is true when a post has image URLs and no imageText yet", () => {
    assert.equal(needsOcr({ imageUrls: ["https://pbs.twimg.com/media/a.jpg"] }), true);
  });

  test("is false when a post has no images", () => {
    assert.equal(needsOcr({ imageUrls: [] }), false);
    assert.equal(needsOcr({}), false);
  });

  test("is false once imageText has already been set", () => {
    assert.equal(
      needsOcr({ imageUrls: ["https://pbs.twimg.com/media/a.jpg"], imageText: "" }),
      false
    );
    assert.equal(
      needsOcr({ imageUrls: ["https://pbs.twimg.com/media/a.jpg"], imageText: "hello" }),
      false
    );
  });
});

describe("mergeImageText", () => {
  test("labels each recognized image's text with its 1-based position", () => {
    assert.equal(
      mergeImageText(["Buy now", "Limited offer"]),
      "Image 1: Buy now; Image 2: Limited offer"
    );
  });

  test("collapses internal whitespace and trims within each image's text", () => {
    assert.equal(mergeImageText(["  Hello   world  \n\n"]), "Image 1: Hello world");
  });

  test("drops images where nothing was recognized, keeping true position numbers for the rest", () => {
    assert.equal(mergeImageText(["", "Real text", "   "]), "Image 2: Real text");
  });

  test("keeps repeated identical text per-image rather than collapsing it away", () => {
    assert.equal(
      mergeImageText(["Same text", "Same text"]),
      "Image 1: Same text; Image 2: Same text"
    );
  });

  test("returns an empty string for no input", () => {
    assert.equal(mergeImageText([]), "");
    assert.equal(mergeImageText(undefined), "");
  });
});

describe("combinedTweetText", () => {
  test("returns the tweet text unchanged when there is no image text", () => {
    assert.equal(combinedTweetText({ text: "Hello world" }), "Hello world");
  });

  test("appends recognized image text distinctly when present", () => {
    const result = combinedTweetText({
      text: "Check this out",
      imageText: "Image 1: BUY THE DIP",
    });
    assert.equal(result, "Check this out\n[Images: Image 1: BUY THE DIP]");
  });

  test("falls back to just the image text when the tweet has no text of its own", () => {
    const result = combinedTweetText({ text: "", imageText: "Image 1: CHART OF THE DAY" });
    assert.equal(result, "[Images: Image 1: CHART OF THE DAY]");
  });

  test("handles a post with neither text nor imageText", () => {
    assert.equal(combinedTweetText({}), "");
  });
});

describe("toLargeImageUrl", () => {
  test("upgrades a small/medium size param to large for higher OCR accuracy", () => {
    assert.equal(
      toLargeImageUrl("https://pbs.twimg.com/media/ABC123?format=jpg&name=small"),
      "https://pbs.twimg.com/media/ABC123?format=jpg&name=large"
    );
    assert.equal(
      toLargeImageUrl("https://pbs.twimg.com/media/ABC123?format=jpg&name=360x360"),
      "https://pbs.twimg.com/media/ABC123?format=jpg&name=large"
    );
  });

  test("adds a large size param when none is present", () => {
    assert.equal(
      toLargeImageUrl("https://pbs.twimg.com/media/ABC123?format=jpg"),
      "https://pbs.twimg.com/media/ABC123?format=jpg&name=large"
    );
  });

  test("returns falsy/non-URL input unchanged rather than throwing", () => {
    assert.equal(toLargeImageUrl(""), "");
    assert.equal(toLargeImageUrl(null), null);
    assert.equal(toLargeImageUrl("not a url"), "not a url");
  });
});
