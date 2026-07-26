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
 * Merge OCR results for a post's image(s), labeling each by its 1-based
 * position (Image 1, Image 2, ...) so results can be checked against the
 * actual images rather than blurred into one unlabeled blob. Images where
 * nothing was recognized are dropped, but the true position numbers of the
 * remaining images are preserved.
 * @param {string[]} texts
 * @returns {string}
 */
export function mergeImageText(texts) {
  return (texts || [])
    .map((t, i) => {
      const cleaned = (t || "").replace(/\s+/g, " ").trim();
      return cleaned ? `Image ${i + 1}: ${cleaned}` : null;
    })
    .filter(Boolean)
    .join("; ");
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
  if (!text) return `[Images: ${imageText}]`;
  return `${text}\n[Images: ${imageText}]`;
}

/**
 * X media URLs carry a `name=` size param (thumb/small/medium/360x360/...).
 * OCR accuracy on stylized/overlaid text degrades badly at low resolution,
 * so rewrite (or add) it to request the largest available rendition before
 * running OCR.
 * @param {string} url
 * @returns {string}
 */
export function toLargeImageUrl(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.searchParams.set("name", "large");
    return u.toString();
  } catch {
    return url;
  }
}

let workerPromise = null;
function getWorker() {
  if (!workerPromise) {
    // Without an errorHandler, tesseract.js's internal message handler
    // synchronously re-throws job-reject errors (e.g. a corrupt/degenerate
    // image) after already rejecting the recognize() promise — an uncaught
    // exception that crashes the whole process regardless of any try/catch
    // around `await worker.recognize()`. Providing errorHandler avoids that
    // second throw; the promise rejection is still handled normally below.
    workerPromise = createWorker("eng", undefined, {
      errorHandler: (err) => {
        console.warn("Tesseract worker error:", err?.message || err);
      },
    });
  }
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
      texts.push(await extractTextFromImage(toLargeImageUrl(url)));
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
