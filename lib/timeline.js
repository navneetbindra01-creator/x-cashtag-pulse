/**
 * Aggregate scraped tweets into a daily timeline.
 */

/**
 * @typedef {object} Tweet
 * @property {string} statusId
 * @property {string} author
 * @property {string|null} createdAt
 * @property {number} likes
 * @property {number} retweets
 * @property {number} [replies]
 * @property {number} [views]
 * @property {string} [text]
 * @property {string} [url]
 */

/**
 * ISO date (UTC) YYYY-MM-DD from tweet timestamp.
 */
export function tweetDay(tweet) {
  if (!tweet.createdAt) return null;
  const d = new Date(tweet.createdAt);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Build daily series: tweet count, unique accounts, likes, retweets.
 * @param {Tweet[]} posts
 * @returns {{ daily: object[], summary: object }}
 */
export function buildTimeline(posts) {
  /** @type {Map<string, { date: string, tweetCount: number, accounts: Set<string>, likes: number, retweets: number, replies: number, views: number, tweets: object[] }>} */
  const byDay = new Map();

  for (const p of posts) {
    const day = tweetDay(p);
    if (!day) continue;
    if (!byDay.has(day)) {
      byDay.set(day, {
        date: day,
        tweetCount: 0,
        accounts: new Set(),
        likes: 0,
        retweets: 0,
        replies: 0,
        views: 0,
        tweets: [],
      });
    }
    const bucket = byDay.get(day);
    bucket.tweetCount += 1;
    bucket.accounts.add((p.author || "").toLowerCase());
    bucket.likes += p.likes || 0;
    bucket.retweets += p.retweets || 0;
    bucket.replies += p.replies || 0;
    bucket.views += p.views || 0;
    bucket.tweets.push({
      statusId: p.statusId,
      author: p.author,
      likes: p.likes || 0,
      retweets: p.retweets || 0,
      replies: p.replies || 0,
      views: p.views || 0,
      text: (p.text || "").slice(0, 280),
      url: p.url,
      createdAt: p.createdAt,
    });
  }

  const daily = [...byDay.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((b) => ({
      date: b.date,
      tweetCount: b.tweetCount,
      distinctAccounts: b.accounts.size,
      likes: b.likes,
      retweets: b.retweets,
      replies: b.replies,
      views: b.views,
      engagement: b.likes + b.retweets,
      tweets: b.tweets.sort((x, y) => (y.likes || 0) - (x.likes || 0)),
    }));

  const allAuthors = new Set(
    posts.map((p) => (p.author || "").toLowerCase()).filter(Boolean)
  );

  const summary = {
    postCount: posts.length,
    distinctAccounts: allAuthors.size,
    totalLikes: posts.reduce((s, p) => s + (p.likes || 0), 0),
    totalRetweets: posts.reduce((s, p) => s + (p.retweets || 0), 0),
    totalReplies: posts.reduce((s, p) => s + (p.replies || 0), 0),
    totalViews: posts.reduce((s, p) => s + (p.views || 0), 0),
    firstDate: daily[0]?.date || null,
    lastDate: daily[daily.length - 1]?.date || null,
    dayCount: daily.length,
    peakTweetDay: daily.reduce(
      (best, d) => (!best || d.tweetCount > best.tweetCount ? d : best),
      null
    ),
    peakEngagementDay: daily.reduce(
      (best, d) => (!best || d.engagement > best.engagement ? d : best),
      null
    ),
  };

  return { daily, summary };
}
