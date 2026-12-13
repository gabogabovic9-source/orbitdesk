/** Pure scoring/ranking logic. No I/O. */

export interface VideoMetrics {
  videoId: string;
  publishedAt: string; // ISO
  views: number;
  estimatedMinutesWatched: number;
  averageViewPercentage: number; // 0-100+ (Shorts can loop past 100)
  likes: number;
  subscribersGained: number;
  /** Optional design dimensions, used to learn what worked. */
  dims?: Record<string, string>;
}

export interface Ranked extends VideoMetrics {
  score: number;
  features: Record<string, number>;
  rank: number;
}

export type Weights = Record<string, number>;

export const DEFAULT_WEIGHTS: Weights = {
  views: 0.25,
  averageViewPercentage: 0.35,
  estimatedMinutesWatched: 0.15,
  likeRate: 0.15,
  subscriberRate: 0.1,
};

const DAY = 86_400_000;

export function isMature(publishedAt: string, now: Date, matureAfterDays: number): boolean {
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return false;
  return now.getTime() - t >= matureAfterDays * DAY;
}

export function features(m: VideoMetrics): Record<string, number> {
  const views = Math.max(0, m.views || 0);
  const safe = (n: number) => (Number.isFinite(n) ? n : 0);
  return {
    views: Math.log10(1 + views),
    averageViewPercentage: safe(m.averageViewPercentage),
    estimatedMinutesWatched: Math.log10(1 + Math.max(0, safe(m.estimatedMinutesWatched))),
    likeRate: views > 0 ? safe(m.likes) / views : 0,
    subscriberRate: views > 0 ? safe(m.subscribersGained) / views : 0,
  };
}

export function zScores(values: number[]): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return values.map(() => 0);
  return values.map((v) => (v - mean) / sd);
}

/**
 * Ranks videos by a weighted sum of z-scored features, computed only over
 * mature videos (so young videos neither win nor distort the baseline).
 */
export function rankVideos(
  videos: VideoMetrics[],
  opts: { now: Date; matureAfterDays: number; weights?: Weights },
): { ranked: Ranked[]; immature: VideoMetrics[] } {
  const weights = opts.weights ?? DEFAULT_WEIGHTS;
  const mature = videos.filter((v) => isMature(v.publishedAt, opts.now, opts.matureAfterDays));
  const immature = videos.filter((v) => !isMature(v.publishedAt, opts.now, opts.matureAfterDays));
  const feats = mature.map(features);
  const keys = Object.keys(weights);
  const z: Record<string, number[]> = {};
  for (const k of keys) z[k] = zScores(feats.map((f) => f[k] ?? 0));

  const scored = mature.map((v, i) => ({
    ...v,
    features: feats[i],
    score: keys.reduce((s, k) => s + weights[k] * z[k][i], 0),
    rank: 0,
  }));
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.views - a.views ||
      Date.parse(a.publishedAt) - Date.parse(b.publishedAt) ||
      a.videoId.localeCompare(b.videoId),
  );
  scored.forEach((s, i) => (s.rank = i + 1));
  return { ranked: scored, immature };
}

export function pickWinner(ranked: Ranked[], minMature = 3): Ranked | null {
  if (ranked.length < minMature) return null;
  return ranked[0];
}

/** Mean score per value of each design dimension: what tends to work. */
export function dimensionEffects(ranked: Ranked[]): Record<string, Record<string, { mean: number; n: number }>> {
  const acc: Record<string, Record<string, { sum: number; n: number }>> = {};
  for (const r of ranked) {
    for (const [dim, val] of Object.entries(r.dims ?? {})) {
      acc[dim] ??= {};
      acc[dim][val] ??= { sum: 0, n: 0 };
      acc[dim][val].sum += r.score;
      acc[dim][val].n += 1;
    }
  }
  const out: Record<string, Record<string, { mean: number; n: number }>> = {};
  for (const [dim, vals] of Object.entries(acc)) {
    out[dim] = {};
    for (const [val, { sum, n }] of Object.entries(vals)) out[dim][val] = { mean: sum / n, n };
  }
  return out;
}
