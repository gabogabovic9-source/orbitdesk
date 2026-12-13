import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ROOT, loadPipeline } from "../core/config.js";
import { getVideo, updateVideo, videos, type VideoRow } from "../core/db.js";
import { localDate, zonedTimeToUtc } from "../core/schedule.js";
import { withShortsTag } from "../core/scriptRules.js";
import { suggestSlots } from "../stages.js";
import { log } from "../core/log.js";

const SHOWN = ["in_review", "needs_changes", "approved", "rejected", "uploaded", "published"];

function toLocalInput(iso: string | null, tz: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return `${localDate(d, tz)}T${time}`;
}

function view(v: VideoRow, tz: string) {
  const s = v.script ? JSON.parse(v.script) : null;
  return {
    id: v.id, batch: v.batch, status: v.status, title: v.title, description: v.description,
    tags: JSON.parse(v.tags ?? "[]"), scheduledLocal: toLocalInput(v.scheduled_at, tz), scheduledAt: v.scheduled_at,
    duration: v.duration_s, youtubeId: v.youtube_id, warning: v.error, note: v.review_note,
    brief: JSON.parse(v.brief), script: s ? [s.hook, ...s.body, s.cta].join(" ") : "", idea: s?.idea ?? "",
  };
}

/** Validates and applies a review action. Exported for tests. */
export function applyReview(id: string, body: Record<string, unknown>, now = new Date()): { ok: true } | { ok: false; error: string } {
  const cfg = loadPipeline();
  const tz = cfg.schedule.timezone;
  const v = getVideo(id);
  if (!v) return { ok: false, error: "not found" };
  if (v.youtube_id) return { ok: false, error: "already uploaded; change it in YouTube Studio" };
  const action = String(body.action ?? "");

  const fields: Partial<VideoRow> = {};
  if (typeof body.title === "string") {
    const t = withShortsTag(body.title.trim());
    if (!body.title.trim()) return { ok: false, error: "title is empty" };
    if (t.length > 100) return { ok: false, error: `title is ${t.length} characters (max 100 incl. #Shorts)` };
    fields.title = t;
  }
  if (typeof body.description === "string") {
    if (body.description.length > 5000) return { ok: false, error: "description over 5000 characters" };
    fields.description = body.description;
  }
  if (Array.isArray(body.tags)) {
    const tags = body.tags.map(String).map((t) => t.trim()).filter(Boolean);
    if (tags.join(",").length > 450) return { ok: false, error: "tags too long" };
    fields.tags = JSON.stringify(tags);
  }
  if (typeof body.scheduledLocal === "string" && body.scheduledLocal) {
    const [d, t] = body.scheduledLocal.split("T");
    const at = zonedTimeToUtc(d, t, tz);
    if (Number.isNaN(at.getTime())) return { ok: false, error: "invalid date/time" };
    fields.scheduled_at = at.toISOString();
  }

  if (action === "approve") {
    if (!["in_review", "needs_changes"].includes(v.status)) return { ok: false, error: `cannot approve from status ${v.status}` };
    if (!v.video_path) return { ok: false, error: "no rendered video" };
    const when = fields.scheduled_at ?? v.scheduled_at;
    if (!when) return { ok: false, error: "choose a scheduled time first" };
    if (Date.parse(when) < now.getTime() + cfg.schedule.minLeadMinutes * 60_000)
      return { ok: false, error: `scheduled time must be at least ${cfg.schedule.minLeadMinutes} minutes from now` };
    const clash = videos({ status: ["approved", "uploaded"] }).find((x) => x.id !== id && x.scheduled_at === when);
    if (clash) return { ok: false, error: `${clash.id} is already scheduled at that time` };
    Object.assign(fields, { status: "approved", approved_at: now.toISOString() });
  } else if (action === "unapprove") {
    if (v.status !== "approved") return { ok: false, error: "not approved" };
    Object.assign(fields, { status: "in_review", approved_at: null });
  } else if (action === "reject") {
    Object.assign(fields, { status: "rejected", approved_at: null });
  } else if (action === "needs_changes") {
    const note = String(body.note ?? "").trim();
    if (!note) return { ok: false, error: "write what should change" };
    Object.assign(fields, { status: "needs_changes", approved_at: null, review_note: note });
  } else if (action !== "save") {
    return { ok: false, error: `unknown action ${action}` };
  }
  updateVideo(id, fields);
  return { ok: true };
}

/** Local addresses, plus Google Cloud Shell's Web Preview (https://<port>-....cloudshell.dev). */
export function originAllowed(origin: string | undefined, port: number): boolean {
  if (!origin) return true;
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  try {
    const u = new URL(origin);
    return u.protocol === "https:" && u.hostname.startsWith(`${port}-`) && u.hostname.endsWith(".cloudshell.dev");
  } catch {
    return false;
  }
}

export function startReviewServer(port = Number(process.env.REVIEW_PORT ?? 4321)): http.Server {
  const tz = loadPipeline().schedule.timezone;
  suggestSlots();
  const page = fs.readFileSync(path.join(ROOT, "src", "review", "index.html"), "utf8");
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
      } else if (req.method === "GET" && url.pathname === "/api/items") {
        const items = videos({ status: SHOWN as never }).map((v) => view(v, tz));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ timezone: tz, items }));
      } else if (req.method === "GET" && url.pathname.startsWith("/video/")) {
        const v = getVideo(decodeURIComponent(url.pathname.slice(7)));
        if (!v?.video_path || !fs.existsSync(v.video_path)) { res.writeHead(404).end(); return; }
        const size = fs.statSync(v.video_path).size;
        const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
        if (m) {
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2] ? Number(m[2]) : size - 1;
          res.writeHead(206, { "content-type": "video/mp4", "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
          fs.createReadStream(v.video_path, { start, end }).pipe(res);
        } else {
          res.writeHead(200, { "content-type": "video/mp4", "accept-ranges": "bytes", "content-length": size });
          fs.createReadStream(v.video_path).pipe(res);
        }
      } else if (req.method === "POST" && url.pathname.startsWith("/api/items/")) {
        // Blocks other websites from posting to the local server (CSRF).
        if (!originAllowed(req.headers.origin, port)) { res.writeHead(403).end(); return; }
        if (!String(req.headers["content-type"]).startsWith("application/json")) { res.writeHead(415).end(); return; }
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const result = applyReview(decodeURIComponent(url.pathname.slice(11)), JSON.parse(raw || "{}"));
        res.writeHead(result.ok ? 200 : 400, { "content-type": "application/json" }).end(JSON.stringify(result));
      } else {
        res.writeHead(404).end();
      }
    } catch (e) {
      log.error(e);
      res.writeHead(500).end();
    }
  });
  server.listen(port, "127.0.0.1", () => log.info(`Review queue: http://127.0.0.1:${port}  (Ctrl+C to stop)`));
  return server;
}
