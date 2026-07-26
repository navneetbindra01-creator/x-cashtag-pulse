import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  needsOcr,
  mergeImageText,
  combinedTweetText,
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
  test("joins multiple recognized strings with a separator", () => {
    assert.equal(mergeImageText(["Buy now", "Limited offer"]), "Buy now | Limited offer");
  });

  test("collapses internal whitespace and trims", () => {
    assert.equal(mergeImageText(["  Hello   world  \n\n"]), "Hello world");
  });

  test("drops empty/whitespace-only recognitions", () => {
    assert.equal(mergeImageText(["", "   ", "Real text"]), "Real text");
  });

  test("dedupes identical recognized strings", () => {
    assert.equal(mergeImageText(["Same text", "Same text"]), "Same text");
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
      imageText: "BUY THE DIP",
    });
    assert.equal(result, "Check this out\n[Image text: BUY THE DIP]");
  });

  test("falls back to just the image text when the tweet has no text of its own", () => {
    const result = combinedTweetText({ text: "", imageText: "CHART OF THE DAY" });
    assert.equal(result, "[Image text: CHART OF THE DAY]");
  });

  test("handles a post with neither text nor imageText", () => {
    assert.equal(combinedTweetText({}), "");
  });
});
