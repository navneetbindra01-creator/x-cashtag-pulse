/**
 * Extract text from tweet images (OCR) so it can be surfaced alongside the
 * tweet's own text in the HTML report.
 */
import { createWorker } from "tesseract.js";

/**
 * True when a post has image(s) attached and hasn't been OCR'd yet.
 * @param {{ imageUrls?: string[], imageText?: string }} post
 * @returns {boolean}
 */
export function needsOcr(post) {
  return (
    Array.isArray(post?.imageUrls) &&
    post.imageUrls.length > 0 &&
    post.imageText == null
  );
}

/**
 * Merge OCR results for a post's image(s) into a single normalized string:
 * whitespace collapsed, empty recognitions dropped, duplicates removed.
 * @param {string[]} texts
 * @returns {string}
 */
export function mergeImageText(texts) {
  const cleaned = (texts || [])
    .map((t) => (t || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return [...new Set(cleaned)].join(" | ");
}

/**
 * Build the display text for the Tweets table: the tweet's own text, plus
 * any OCR'd image text appended distinctly.
 * @param {{ text?: string, imageText?: string }} post
 * @returns {string}
 */
export function combinedTweetText(post) {
  const text = (post?.text || "").trim();
  const imageText = (post?.imageText || "").trim();
  if (!imageText) return text;
  if (!text) return `[Image text: ${imageText}]`;
  return `${text}\n[Image text: ${imageText}]`;
}

let workerPromise = null;
function getWorker() {
  if (!workerPromise) workerPromise = createWorker("eng");
  return workerPromise;
}

/**
 * OCR a single image (URL or Buffer). Never throws — returns "" on failure.
 * @param {string|Buffer} source
 * @returns {Promise<string>}
 */
export async function extractTextFromImage(source) {
  try {
    const worker = await getWorker();
    const {
      data: { text },
    } = await worker.recognize(source);
    return (text || "").trim();
  } catch (e) {
    console.warn("OCR failed:", e?.message || e);
    return "";
  }
}

/**
 * Run OCR over every post's image(s) that hasn't been processed yet.
 * Returns a new array; posts without images are passed through unchanged.
 * @param {Array<{imageUrls?: string[], imageText?: string}>} posts
 * @param {{ quiet?: boolean }} [opts]
 * @returns {Promise<object[]>}
 */
export async function extractImageText(posts, opts = {}) {
  const quiet = !!opts.quiet;
  const out = [];
  for (const post of posts) {
    if (!needsOcr(post)) {
      out.push(post);
      continue;
    }
    const texts = [];
    for (const url of post.imageUrls) {
      texts.push(await extractTextFromImage(url));
    }
    const imageText = mergeImageText(texts);
    if (!quiet && imageText) {
      console.log(
        `OCR: @${post.author || "?"} — "${imageText.slice(0, 60)}${imageText.length > 60 ? "…" : ""}"`
      );
    }
    out.push({ ...post, imageText });
  }
  return out;
}

/** Release the tesseract.js worker (call once at the end of a run). */
export async function terminateOcr() {
  if (workerPromise) {
    const worker = await workerPromise;
    await worker.terminate();
    workerPromise = null;
  }
}
