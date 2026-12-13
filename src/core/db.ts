import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ROOT } from "./config.js";
import { monthKey } from "./costGuard.js";

export type VideoStatus =
  | "planned" | "scripted" | "voiced" | "transcribed" | "rendered" | "in_review"
  | "approved" | "rejected" | "needs_changes" | "uploaded" | "published" | "failed";

export interface VideoRow {
  id: string; batch: number; status: VideoStatus; brief: string; script: string | null;
  title: string | null; description: string | null; tags: string | null;
  audio_path: string | null; captions_path: string | null; video_path: string | null;
  duration_s: number | null; scheduled_at: string | null; approved_at: string | null;
  review_note: string | null; youtube_id: string | null; uploaded_at: string | null;
  published_at: string | null; error: string | null; created_at: string; updated_at: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL,
  parent_video_id TEXT, notes TEXT
);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY, batch INTEGER NOT NULL REFERENCES batches(id), status TEXT NOT NULL,
  brief TEXT NOT NULL, script TEXT, title TEXT, description TEXT, tags TEXT,
  audio_path TEXT, captions_path TEXT, video_path TEXT, duration_s REAL,
  scheduled_at TEXT, approved_at TEXT, review_note TEXT,
  youtube_id TEXT UNIQUE, uploaded_at TEXT, published_at TEXT, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS variants (
  video_id TEXT PRIMARY KEY REFERENCES videos(id), parent_video_id TEXT,
  variable TEXT NOT NULL, value TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_videos (
  youtube_id TEXT PRIMARY KEY, title TEXT, published_at TEXT, duration_s REAL, source TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS metrics (
  youtube_id TEXT NOT NULL, fetched_at TEXT NOT NULL, window_days INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (youtube_id, fetched_at)
);
CREATE TABLE IF NOT EXISTS trending (
  youtube_id TEXT NOT NULL, region TEXT NOT NULL, fetched_at TEXT NOT NULL, title TEXT,
  channel_title TEXT, duration_s REAL, views INTEGER, likes INTEGER, category_id TEXT,
  PRIMARY KEY (youtube_id, region, fetched_at)
);
CREATE TABLE IF NOT EXISTS cost_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, month TEXT NOT NULL,
  stage TEXT NOT NULL, provider TEXT NOT NULL, usd REAL NOT NULL, video_id TEXT, detail TEXT
);
CREATE TABLE IF NOT EXISTS uploads_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT NOT NULL, quota_day TEXT NOT NULL, at TEXT NOT NULL
);
`;

let _db: DatabaseSync | null = null;

export function db(file = process.env.PIPELINE_DB ?? path.join(ROOT, "data", "pipeline.db")): DatabaseSync {
  if (_db) return _db;
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  _db = new DatabaseSync(file);
  _db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  _db.exec(SCHEMA);
  return _db;
}

const nowIso = () => new Date().toISOString();

export function createBatch(kind: "explore" | "variants", parentVideoId?: string, notes?: string): number {
  const r = db().prepare("INSERT INTO batches (kind, created_at, parent_video_id, notes) VALUES (?, ?, ?, ?)")
    .run(kind, nowIso(), parentVideoId ?? null, notes ?? null);
  return Number(r.lastInsertRowid);
}

export function insertVideo(id: string, batch: number, brief: unknown): void {
  const t = nowIso();
  db().prepare("INSERT INTO videos (id, batch, status, brief, created_at, updated_at) VALUES (?, ?, 'planned', ?, ?, ?)")
    .run(id, batch, JSON.stringify(brief), t, t);
}

export function updateVideo(id: string, fields: Partial<Omit<VideoRow, "id" | "created_at">>): void {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  db().prepare(`UPDATE videos SET ${sets}, updated_at = ? WHERE id = ?`)
    .run(...keys.map((k) => (fields as Record<string, unknown>)[k] as never), nowIso(), id);
}

export const getVideo = (id: string) => db().prepare("SELECT * FROM videos WHERE id = ?").get(id) as unknown as VideoRow | undefined;

export function videos(where: { batch?: number; status?: VideoStatus | VideoStatus[] } = {}): VideoRow[] {
  const cond: string[] = [], args: (string | number)[] = [];
  if (where.batch !== undefined) { cond.push("batch = ?"); args.push(where.batch); }
  if (where.status) {
    const s = Array.isArray(where.status) ? where.status : [where.status];
    cond.push(`status IN (${s.map(() => "?").join(",")})`); args.push(...s);
  }
  const sql = `SELECT * FROM videos ${cond.length ? "WHERE " + cond.join(" AND ") : ""} ORDER BY created_at, id`;
  return db().prepare(sql).all(...args) as unknown as VideoRow[];
}

export function latestBatch(): number | null {
  const r = db().prepare("SELECT MAX(id) AS id FROM batches").get() as { id: number | null };
  return r.id;
}

export function recordCost(stage: string, provider: string, usd: number, videoId?: string, detail?: string) {
  const t = new Date();
  db().prepare("INSERT INTO cost_ledger (at, month, stage, provider, usd, video_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(t.toISOString(), monthKey(t), stage, provider, usd, videoId ?? null, detail ?? null);
}

export function monthToDateSpend(t = new Date()): number {
  const r = db().prepare("SELECT COALESCE(SUM(usd), 0) AS s FROM cost_ledger WHERE month = ?").get(monthKey(t)) as { s: number };
  return r.s;
}
