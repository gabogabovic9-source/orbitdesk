import { describe, expect, it } from "vitest";
import { dimensionEffects, features, isMature, pickWinner, rankVideos, zScores, type VideoMetrics } from "../src/core/scoring.js";

const now = new Date("2026-12-20T12:00:00Z");
const v = (id: string, daysAgo: number, p: Partial<VideoMetrics> = {}): VideoMetrics => ({
  videoId: id,
  publishedAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
  views: 1000, estimatedMinutesWatched: 300, averageViewPercentage: 70, likes: 40, subscribersGained: 2, ...p,
});

describe("scoring", () => {
  it("z-scores are zero when all values are equal", () => {
    expect(zScores([5, 5, 5])).toEqual([0, 0, 0]);
    expect(zScores([])).toEqual([]);
  });

  it("treats zero views without dividing by zero", () => {
    const f = features(v("a", 10, { views: 0, likes: 0 }));
    expect(f.likeRate).toBe(0);
    expect(f.subscriberRate).toBe(0);
    expect(Number.isFinite(f.views)).toBe(true);
  });

  it("excludes immature videos from ranking", () => {
    const { ranked, immature } = rankVideos([v("old", 8), v("new", 2, { views: 1e6 })], { now, matureAfterDays: 7 });
    expect(ranked.map((r) => r.videoId)).toEqual(["old"]);
    expect(immature.map((r) => r.videoId)).toEqual(["new"]);
  });

  it("rewards retention more than raw views with default weights", () => {
    const { ranked } = rankVideos(
      [
        v("viral_but_skipped", 10, { views: 5000, averageViewPercentage: 30, estimatedMinutesWatched: 400 }),
        v("watched_through", 10, { views: 3000, averageViewPercentage: 110, estimatedMinutesWatched: 900 }),
        v("average", 10),
      ],
      { now, matureAfterDays: 7 },
    );
    expect(ranked[0].videoId).toBe("watched_through");
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("breaks exact ties deterministically", () => {
    const { ranked } = rankVideos([v("b", 9), v("a", 9)], { now, matureAfterDays: 7 });
    expect(ranked.map((r) => r.videoId)).toEqual(["a", "b"]);
  });

  it("handles invalid dates and missing metrics", () => {
    expect(isMature("not a date", now, 7)).toBe(false);
    const { ranked } = rankVideos([v("x", 9, { averageViewPercentage: NaN })], { now, matureAfterDays: 7 });
    expect(ranked[0].score).toBe(0);
  });

  it("needs a minimum number of mature videos before naming a winner", () => {
    const { ranked } = rankVideos([v("a", 9), v("b", 9)], { now, matureAfterDays: 7 });
    expect(pickWinner(ranked, 3)).toBeNull();
    expect(pickWinner(ranked, 2)?.videoId).toBeDefined();
  });

  it("aggregates score by design dimension", () => {
    const { ranked } = rankVideos(
      [v("a", 9, { dims: { format: "x" }, averageViewPercentage: 95 }), v("b", 9, { dims: { format: "y" }, averageViewPercentage: 40 })],
      { now, matureAfterDays: 7 },
    );
    const eff = dimensionEffects(ranked);
    expect(eff.format.x.mean).toBeGreaterThan(eff.format.y.mean);
    expect(eff.format.x.n).toBe(1);
  });
});
