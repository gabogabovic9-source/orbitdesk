import fs from "node:fs";
import path from "node:path";
import { ROOT, loadPipeline } from "../core/config.js";
import { db, videos, type VideoRow } from "../core/db.js";
import { localDate } from "../core/schedule.js";
import type { Ranked } from "../core/scoring.js";

const tz = () => loadPipeline().schedule.timezone;
const local = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: tz(), dateStyle: "medium", timeStyle: "short" }) : "-";
const yt = (id: string | null) => (id ? `[${id}](https://youtu.be/${id})` : "-");
const esc = (s: string | null) => (s ?? "").replace(/\|/g, "\\|");

function write(name: string, md: string): string {
  const dir = path.join(ROOT, "reports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, md);
  return file;
}

/** What was made, approved and posted in one batch, plus spend and the variant log. */
export function batchReport(batch: number): string {
  const rows = videos({ batch });
  const b = db().prepare("SELECT * FROM batches WHERE id = ?").get(batch) as
    | { kind: string; created_at: string; notes: string | null }
    | undefined;
  if (!b) throw new Error(`No batch ${batch}`);
  const count = (pred: (v: VideoRow) => boolean) => rows.filter(pred).length;
  const made = count((v) => !!v.video_path);
  const approved = count((v) => !!v.approved_at);
  const posted = count((v) => !!v.youtube_id);
  const spend = (
    db()
      .prepare("SELECT COALESCE(SUM(usd),0) AS s FROM cost_ledger WHERE video_id IN (SELECT id FROM videos WHERE batch = ?)")
      .get(batch) as { s: number }
  ).s;
  const variants = db()
    .prepare(
      "SELECT v.video_id, v.variable, v.value, v.parent_video_id FROM variants v JOIN videos x ON x.id = v.video_id WHERE x.batch = ? ORDER BY v.video_id",
    )
    .all(batch) as { video_id: string; variable: string; value: string; parent_video_id: string | null }[];

  const md = [
    `# Batch ${batch} report (${b.kind})`,
    "",
    `Generated ${local(new Date().toISOString())} (${tz()}). ${b.notes ?? ""}`,
    "",
    "## Summary",
    "",
    "| Planned | Made (rendered) | Approved | Rejected | Needs changes | Posted (uploaded + scheduled) | Failed | Spend |",
    "|---|---|---|---|---|---|---|---|",
    `| ${rows.length} | ${made} | ${approved} | ${count((v) => v.status === "rejected")} | ${count((v) => v.status === "needs_changes")} | ${posted} | ${count((v) => v.status === "failed")} | $${spend.toFixed(2)} |`,
    "",
    "## Videos",
    "",
    "| ID | Status | Title | Format / hook / length | Duration | Scheduled | YouTube |",
    "|---|---|---|---|---|---|---|",
    ...rows.map((v) => {
      const br = JSON.parse(v.brief);
      return `| ${v.id} | ${v.status} | ${esc(v.title)} | ${br.format} / ${br.hookType} / ${br.lengthBucket} | ${v.duration_s ? v.duration_s.toFixed(0) + " s" : "-"} | ${local(v.scheduled_at)} | ${yt(v.youtube_id)} |`;
    }),
    "",
    ...(variants.length
      ? [
          "## Variant log (what each one tested)",
          "",
          "| Video | Variable changed | New value | Parent |",
          "|---|---|---|---|",
          ...variants.map((x) => `| ${x.video_id} | ${x.variable} | ${esc(x.value)} | ${yt(x.parent_video_id)} |`),
          "",
        ]
      : []),
    ...(rows.some((v) => v.error)
      ? ["## Problems", "", ...rows.filter((v) => v.error).map((v) => `- ${v.id}: ${esc(v.error)}`), ""]
      : []),
  ].join("\n");
  return write(`batch-${batch}.md`, md);
}

/** Weekly ranking of every mature Short, linked back to the brief it tested. */
export function weeklyReport(ranked: Ranked[], immatureCount: number): string {
  const byYt = new Map(videos().filter((v) => v.youtube_id).map((v) => [v.youtube_id!, v]));
  const md = [
    `# Weekly performance (${localDate(new Date(), tz())})`,
    "",
    `${ranked.length} Shorts ranked (first 7 days of each). ${immatureCount} too young to rank.`,
    "",
    "| Rank | Score | Views | Avg % viewed | Likes | Subs | Video | Format / hook / length |",
    "|---|---|---|---|---|---|---|---|",
    ...ranked.map((r) => {
      const v = byYt.get(r.videoId);
      const br = v ? JSON.parse(v.brief) : null;
      return `| ${r.rank} | ${r.score.toFixed(2)} | ${r.views} | ${r.averageViewPercentage.toFixed(0)}% | ${r.likes} | ${r.subscribersGained} | ${yt(r.videoId)} ${v ? v.id : ""} | ${br ? `${br.format} / ${br.hookType} / ${br.lengthBucket}` : "-"} |`;
    }),
    "",
  ].join("\n");
  return write(`week-${localDate(new Date(), tz())}.md`, md);
}
