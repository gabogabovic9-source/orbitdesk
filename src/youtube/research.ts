import { db } from "../core/db.js";
import { loadPipeline, loadScoring } from "../core/config.js";
import { rankVideos, dimensionEffects, type VideoMetrics } from "../core/scoring.js";
import { log } from "../core/log.js";
import { isoDurationSeconds, yt, yta } from "./client.js";

const ymd = (t: Date) => t.toISOString().slice(0, 10);

/** Lists the channel's own Shorts (<= 180 s) from its uploads playlist. */
export async function syncOwnShorts(): Promise<number> {
  const api = yt();
  const ch = await api.channels.list({ part: ["contentDetails"], mine: true });
  const uploads = ch.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) { log.warn("No channel found for this account."); return 0; }
  let pageToken: string | undefined; let n = 0;
  do {
    const pl = await api.playlistItems.list({ part: ["contentDetails"], playlistId: uploads, maxResults: 50, pageToken });
    const ids = (pl.data.items ?? []).map((i) => i.contentDetails?.videoId).filter((x): x is string => !!x);
    if (ids.length) {
      const vids = await api.videos.list({ part: ["snippet", "contentDetails", "status"], id: ids });
      for (const v of vids.data.items ?? []) {
        const dur = isoDurationSeconds(v.contentDetails?.duration);
        if (dur > 180 || !v.id) continue;
        db().prepare("INSERT OR REPLACE INTO channel_videos (youtube_id, title, published_at, duration_s, source) VALUES (?, ?, ?, ?, 'own')")
          .run(v.id, v.snippet?.title ?? "", v.status?.publishAt ?? v.snippet?.publishedAt ?? "", dur);
        n++;
      }
    }
    pageToken = pl.data.nextPageToken ?? undefined;
  } while (pageToken);
  return n;
}

/** Pulls first-N-days metrics for each own Short from the Analytics API. */
export async function fetchMetrics(windowDays: number): Promise<VideoMetrics[]> {
  const rows = db().prepare("SELECT youtube_id, published_at FROM channel_videos WHERE source = 'own'").all() as { youtube_id: string; published_at: string }[];
  const out: VideoMetrics[] = [];
  const api = yta();
  const today = new Date();
  for (const r of rows) {
    const start = new Date(r.published_at);
    if (Number.isNaN(start.getTime()) || start > today) continue;
    const end = new Date(Math.min(start.getTime() + (windowDays - 1) * 86_400_000, today.getTime()));
    const res = await api.reports.query({
      ids: "channel==MINE", startDate: ymd(start), endDate: ymd(end),
      metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,subscribersGained",
      filters: `video==${r.youtube_id}`,
    });
    const headers = (res.data.columnHeaders ?? []).map((h) => h.name ?? "");
    const row = res.data.rows?.[0] ?? headers.map(() => 0);
    const m = Object.fromEntries(headers.map((h, i) => [h, Number(row[i] ?? 0)])) as Record<string, number>;
    db().prepare("INSERT OR REPLACE INTO metrics (youtube_id, fetched_at, window_days, data) VALUES (?, ?, ?, ?)")
      .run(r.youtube_id, today.toISOString(), windowDays, JSON.stringify(m));
    const own = db().prepare("SELECT brief FROM videos WHERE youtube_id = ?").get(r.youtube_id) as { brief: string } | undefined;
    const brief = own ? JSON.parse(own.brief) : null;
    out.push({
      videoId: r.youtube_id, publishedAt: r.published_at,
      views: m.views ?? 0, estimatedMinutesWatched: m.estimatedMinutesWatched ?? 0,
      averageViewPercentage: m.averageViewPercentage ?? 0, likes: m.likes ?? 0, subscribersGained: m.subscribersGained ?? 0,
      dims: brief ? { format: brief.format, hookType: brief.hookType, lengthBucket: brief.lengthBucket, visualStyle: brief.visualStyle, pacing: brief.pacing } : undefined,
    });
  }
  return out;
}

/** Official "most popular" chart per region/category, filtered to Shorts length. Titles feed the script prompt as inspiration. */
export async function syncTrending(): Promise<number> {
  const cfg = loadPipeline().youtube.trending;
  const api = yt(); const t = new Date().toISOString(); let n = 0;
  for (const region of cfg.regions) for (const categoryId of cfg.categoryIds) {
    try {
      const res = await api.videos.list({ part: ["snippet", "contentDetails", "statistics"], chart: "mostPopular", regionCode: region, videoCategoryId: categoryId, maxResults: 50 });
      for (const v of res.data.items ?? []) {
        const dur = isoDurationSeconds(v.contentDetails?.duration);
        if (!v.id || dur > cfg.maxDurationSeconds) continue;
        db().prepare("INSERT OR REPLACE INTO trending VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(v.id, region, t, v.snippet?.title ?? "", v.snippet?.channelTitle ?? "", dur, Number(v.statistics?.viewCount ?? 0), Number(v.statistics?.likeCount ?? 0), categoryId);
        n++;
      }
    } catch (e) { log.warn(`trending ${region}/${categoryId} skipped: ${(e as Error).message}`); }
  }
  return n;
}

export function trendingTitles(limit = 20): string[] {
  return (db().prepare("SELECT title FROM trending ORDER BY fetched_at DESC, views DESC LIMIT ?").all(limit) as { title: string }[]).map((r) => r.title);
}

export async function research(): Promise<void> {
  const cfg = loadPipeline(); const sc = loadScoring();
  const own = await syncOwnShorts();
  log.info(`Own Shorts found: ${own}`);
  const trending = await syncTrending();
  log.info(`Trending short videos stored (inspiration for scripts): ${trending}`);
  if (!own) { log.info("New channel: nothing to rank yet. Batch 1 will be an exploration batch."); return; }
  const metrics = await fetchMetrics(sc.windowDays);
  const { ranked, immature } = rankVideos(metrics, { now: new Date(), matureAfterDays: cfg.batches.matureAfterDays, weights: sc.weights });
  log.info("\nRank | score | views | avg % viewed | likes | video");
  for (const r of ranked) log.info(`${String(r.rank).padStart(4)} | ${r.score.toFixed(2).padStart(5)} | ${String(r.views).padStart(5)} | ${r.averageViewPercentage.toFixed(0).padStart(5)}% | ${String(r.likes).padStart(5)} | https://youtu.be/${r.videoId}`);
  if (immature.length) log.info(`(${immature.length} video(s) younger than ${cfg.batches.matureAfterDays} days not ranked yet)`);
  const eff = dimensionEffects(ranked);
  if (Object.keys(eff).length) log.info("\nWhat worked (mean score by dimension):\n" + JSON.stringify(eff, null, 2));
}
