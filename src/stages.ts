import fs from "node:fs";
import path from "node:path";
import { loadFormats, loadPipeline, loadPricing, loadScoring, ROOT } from "./core/config.js";
import { createBatch, db, getVideo, insertVideo, latestBatch, monthToDateSpend, recordCost, updateVideo, videos, type VideoRow } from "./core/db.js";
import { assertWithinBudget, estimateRun } from "./core/costGuard.js";
import { monthlyBudgetUsd } from "./core/secrets.js";
import { nearDuplicate, planExplorationBatch, planVariantBatch, type Brief } from "./core/batchPlan.js";
import { bannedPhrasesFromStyle, buildDescription, hookTimingError, narration, validateScript, withShortsTag, type Script } from "./core/scriptRules.js";
import { nextFreeSlots, publishBlockReason, quotaDay, uploadsAllowedToday } from "./core/schedule.js";
import { pickWinner, rankVideos } from "./core/scoring.js";
import { buildPrompt, styleGuide } from "./llm/prompt.js";
import { anthropicWriter, geminiWriter, manualWriter, type ScriptWriter } from "./llm/providers.js";
import { synthesize, transcribe, type Captions } from "./audio/audio.js";
import { alignScript } from "./core/align.js";
import { fetchNasaImages } from "./render/visuals.js";
import { MEDIA_DIR, renderShort } from "./render/render.js";
import { log } from "./core/log.js";

const brief = (v: VideoRow) => JSON.parse(v.brief) as Brief;
const script = (v: VideoRow) => (v.script ? (JSON.parse(v.script) as Script) : null);
const mediaDir = (id: string) => path.join(MEDIA_DIR, id);

function bucketMidSeconds(b: Brief): number {
  const lb = loadFormats().lengthBuckets.find((x) => x.id === b.lengthBucket)!;
  return (lb.minSeconds + lb.maxSeconds) / 2;
}

/** Budget check for the remaining paid work on a set of videos. Throws before any call. */
export function guard(stage: string, items: VideoRow[]): number {
  const cfg = loadPipeline();
  const audioMinutes = items.reduce((a, v) => a + bucketMidSeconds(brief(v)) / 60, 0);
  const shape = {
    scripts: stage === "script" || stage === "all" ? items.length : 0,
    audioMinutes: stage === "voice" || stage === "transcribe" || stage === "all" ? audioMinutes : 0,
    renders: stage === "render" || stage === "all" ? items.length : 0,
    llmProvider: cfg.llm.provider, ttsEngine: cfg.tts.engine, visualSource: cfg.visuals.pexels ? "pexels" : "nasa",
  };
  const { total, breakdown } = estimateRun(shape, loadPricing());
  const mtd = monthToDateSpend();
  assertWithinBudget({ estimate: total, monthToDate: mtd, budget: monthlyBudgetUsd(), breakdown });
  log.info(`[cost] ${stage}: estimate $${total.toFixed(2)} | month-to-date $${mtd.toFixed(2)} | budget $${monthlyBudgetUsd().toFixed(2)}`);
  return total;
}

function resolveBatch(b?: number): number {
  const id = b ?? latestBatch();
  if (!id) throw new Error("No batch yet. Run: npm run plan");
  return id;
}

export function planFirstBatch(count?: number): number {
  const cfg = loadPipeline();
  const n = count ?? cfg.batches.firstBatchSize;
  const batch = createBatch("explore", undefined, `exploration batch of ${n}`);
  planExplorationBatch(n, loadFormats(), batch).forEach((b, i) => insertVideo(`b${batch}-${String(i + 1).padStart(2, "0")}`, batch, b));
  log.info(`Batch ${batch}: planned ${n} exploration Shorts (spread across formats, hook types and lengths).`);
  return batch;
}

function writer(batch: number): ScriptWriter {
  const c = loadPipeline().llm;
  if (c.provider === "gemini") return geminiWriter(c.gemini.model);
  if (c.provider === "anthropic") return anthropicWriter(c.anthropic.model, c.anthropic.effort);
  return manualWriter(batch);
}

export async function scriptStage(batchArg?: number): Promise<void> {
  const batch = resolveBatch(batchArg);
  const cfg = loadPipeline(); const f = loadFormats();
  const todo = videos({ batch, status: ["planned", "needs_changes"] });
  if (!todo.length) { log.info("Nothing to script."); return; }
  guard("script", todo);
  const style = styleGuide(); const banned = bannedPhrasesFromStyle(style);
  const w = writer(batch);
  const perScript = Number(loadPricing().llm?.[w.name]?.perScript ?? 0);
  const { trendingTitles } = await import("./youtube/research.js");
  let pending = 0;
  for (const v of todo) {
    const b = brief(v);
    const all = videos().filter((x) => x.script && x.id !== v.id);
    const usedIdeas = all.map((x) => script(x)!.idea);
    const parentYt = b.tests && "parentVideoId" in b.tests ? b.tests.parentVideoId : null;
    const parent = parentYt ? videos().find((x) => x.youtube_id === parentYt || x.id === parentYt) : undefined;
    const keepTopic = b.tests && b.tests.variable !== "topic" && b.tests.variable !== "explore";
    const bucket = f.lengthBuckets.find((x) => x.id === b.lengthBucket)!;
    let feedback: string[] = v.review_note ? [`Reviewer note: ${v.review_note}`] : [];
    let ok: Script | null = null;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      const prompt = buildPrompt({ brief: b, cfg, formats: f, style, usedIdeas: keepTopic ? [] : usedIdeas, trendingTitles: trendingTitles(), parentScript: parent?.script ?? undefined, feedback });
      const s = await w.write(prompt, v.id);
      if (!s) { pending++; break; } // manual mode: waiting for pasted reply
      if (perScript > 0) recordCost("script", w.name, perScript, v.id);
      const errs = validateScript(s, { ...cfg.script, bucket, bannedPhrases: banned });
      const dup = keepTopic ? null : nearDuplicate(narration(s), all.map((x) => ({ id: x.id, text: narration(script(x)!) })), cfg.batches.similarityThreshold);
      if (dup) errs.push(`too similar to ${dup.id} (similarity ${dup.score.toFixed(2)}); write a different idea`);
      if (errs.length) { feedback = errs; log.warn(`${v.id} attempt ${attempt}: ${errs.join("; ")}`); continue; }
      ok = s;
    }
    if (!ok) { if (w.name !== "manual") updateVideo(v.id, { status: "failed", error: feedback.join("; ") }); continue; }
    updateVideo(v.id, {
      status: "scripted", script: JSON.stringify(ok), title: withShortsTag(ok.title),
      description: buildDescription(ok), tags: JSON.stringify(ok.tags), error: null, review_note: null,
    });
    log.info(`${v.id}: scripted "${ok.title}"`);
  }
  if (pending) log.info(`\n${pending} prompt(s) written to data/prompts/batch-${batch}/. Paste each *.prompt.md into ChatGPT or Claude, save the JSON reply as <id>.json next to it, then run this command again.`);
}

export function voiceStage(batchArg?: number): void {
  const batch = resolveBatch(batchArg); const cfg = loadPipeline();
  const todo = videos({ batch, status: "scripted" });
  if (!todo.length) { log.info("Nothing to voice."); return; }
  guard("voice", todo);
  for (const v of todo) {
    const s = script(v)!; const dir = mediaDir(v.id); fs.mkdirSync(dir, { recursive: true });
    const wav = path.join(dir, "audio.wav");
    if (cfg.tts.engine === "own") {
      fs.writeFileSync(path.join(dir, "read-this.txt"), narration(s));
      if (!fs.existsSync(wav)) { log.info(`${v.id}: record ${path.relative(ROOT, path.join(dir, "read-this.txt"))} and save it as ${path.relative(ROOT, wav)}`); continue; }
    } else {
      const pace = brief(v).pacing === "fast" ? 1.1 : 1.0;
      const secs = synthesize(narration(s), wav, cfg.tts.voice, cfg.tts.speed * pace);
      log.info(`${v.id}: voiced (${secs.toFixed(1)} s)`);
    }
    updateVideo(v.id, { status: "voiced", audio_path: wav });
  }
}

export function transcribeStage(batchArg?: number): void {
  const batch = resolveBatch(batchArg); const cfg = loadPipeline();
  const todo = videos({ batch, status: "voiced" });
  if (!todo.length) { log.info("Nothing to transcribe."); return; }
  guard("transcribe", todo);
  for (const v of todo) {
    const s = script(v)!; const out = path.join(mediaDir(v.id), "captions.json");
    const heard = transcribe(v.audio_path!, out, cfg.whisper.model);
    // Captions show the exact script words, timed by Whisper.
    const c: Captions = { duration: heard.duration, words: alignScript(narration(s), heard.words, heard.duration) };
    fs.writeFileSync(out, JSON.stringify({ ...c, heard: heard.words }, null, 1));
    const hookErr = hookTimingError(c.words, s.hook, cfg.script.hookMaxSeconds, cfg.script.hookToleranceSeconds);
    if (c.duration >= 179) { updateVideo(v.id, { status: "failed", error: `audio is ${c.duration}s (limit < 180s)` }); continue; }
    updateVideo(v.id, { status: "transcribed", captions_path: out, duration_s: c.duration, error: hookErr ? `warning: ${hookErr}` : null });
    log.info(`${v.id}: ${c.words.length} words, ${c.duration.toFixed(1)} s${hookErr ? " (" + hookErr + ")" : ""}`);
  }
}

export async function renderStage(batchArg?: number): Promise<void> {
  const batch = resolveBatch(batchArg); const cfg = loadPipeline();
  const todo = videos({ batch, status: "transcribed" });
  if (!todo.length) { log.info("Nothing to render."); return; }
  guard("render", todo);
  // 1) Fetch all visuals first: Remotion copies data/media into its bundle once, at the first render.
  const prepared = [];
  for (const v of todo) {
    const s = script(v)!; const b = brief(v);
    let images: string[] = []; let credit = "";
    if (b.visualStyle === "nasa_photo_kenburns" && cfg.visuals.sources.includes("nasa")) {
      const found = await fetchNasaImages(s.visualKeywords, path.join(mediaDir(v.id), "img"), 4);
      images = found.map((x) => path.relative(MEDIA_DIR, x.file).split(path.sep).join("/"));
      credit = found.length ? "Images: NASA" : "";
      if (found.length && !v.description?.includes("NASA Image and Video Library"))
        updateVideo(v.id, { description: `${v.description}\n\nImages: NASA Image and Video Library (${found.map((x) => x.nasaId).join(", ")}). NASA does not endorse this channel.` });
    }
    prepared.push({ v, s, b, images, credit });
  }
  // 2) Render.
  for (const { v, s, b, images, credit } of prepared) {
    const c = JSON.parse(fs.readFileSync(v.captions_path!, "utf8")) as Captions;
    const out = path.join(ROOT, "data", "out", `${v.id}.mp4`);
    log.info(`${v.id}: rendering...`);
    try {
      await renderShort({
        audio: path.relative(MEDIA_DIR, v.audio_path!).split(path.sep).join("/"), images, words: c.words,
        durationInSeconds: c.duration + 0.6, hook: s.hook, visualStyle: b.visualStyle, needs3d: s.needs3d, pacing: b.pacing, credit,
      }, out);
    } catch (e) {
      updateVideo(v.id, { error: `render failed: ${(e as Error).message.slice(0, 300)}` });
      log.error(`${v.id}: render failed; it stays "transcribed" so the next run retries it`);
      continue;
    }
    updateVideo(v.id, { status: "in_review", video_path: out, error: null });
    log.info(`${v.id}: ready for review`);
  }
}

/** Suggests the next free publish slots for items that are in review without a time. */
export function suggestSlots(): void {
  const cfg = loadPipeline();
  const taken = videos().filter((v) => v.scheduled_at && ["approved", "uploaded", "published", "in_review"].includes(v.status)).map((v) => v.scheduled_at!);
  const need = videos({ status: "in_review" }).filter((v) => !v.scheduled_at);
  const slots = nextFreeSlots(need.length, { now: new Date(), timeZone: cfg.schedule.timezone, slots: cfg.schedule.slots, maxPerDay: cfg.schedule.maxPublishesPerDay, minLeadMinutes: cfg.schedule.minLeadMinutes, taken });
  need.forEach((v, i) => slots[i] && updateVideo(v.id, { scheduled_at: slots[i].toISOString() }));
}

export async function publishStage(o: { dryRun?: boolean } = {}): Promise<void> {
  const cfg = loadPipeline(); const now = new Date();
  const approved = videos({ status: "approved" }).sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
  if (!approved.length) { log.info("No approved videos. Approve some in: npm run review"); return; }
  const qd = quotaDay(now);
  const done = (db().prepare("SELECT COUNT(*) AS n FROM uploads_log WHERE quota_day = ?").get(qd) as { n: number }).n;
  let allowed = uploadsAllowedToday({ ...cfg.youtube, uploadsDoneToday: done });
  const { uploadScheduled } = await import("./youtube/upload.js");
  for (const v of approved) {
    const reason = publishBlockReason({ id: v.id, status: v.status, approvedAt: v.approved_at, scheduledAt: v.scheduled_at, youtubeId: v.youtube_id }, now);
    if (reason) { log.warn(`${v.id} not uploaded: ${reason}`); continue; }
    if (allowed <= 0) { log.info(`Daily API quota used up; ${v.id} and the rest will upload on the next run (quota resets at midnight Pacific).`); break; }
    if (o.dryRun) { log.info(`[dry run] would upload ${v.id} "${v.title}" scheduled ${v.scheduled_at}`); allowed--; continue; }
    const id = await uploadScheduled({ file: v.video_path!, title: v.title!, description: v.description!, tags: JSON.parse(v.tags ?? "[]"), publishAt: v.scheduled_at! });
    db().prepare("INSERT INTO uploads_log (video_id, quota_day, at) VALUES (?, ?, ?)").run(v.id, qd, new Date().toISOString());
    updateVideo(v.id, { status: "uploaded", youtube_id: id, uploaded_at: new Date().toISOString() });
    allowed--;
    log.info(`${v.id}: uploaded as https://youtu.be/${id}, scheduled for ${v.scheduled_at}`);
  }
}

/** Weekly: refresh metrics, re-rank, and plan the next batch from the winner. */
export async function feedbackStage(): Promise<string | null> {
  const cfg = loadPipeline(); const sc = loadScoring(); const now = new Date();
  for (const v of videos({ status: "uploaded" })) if (v.scheduled_at && Date.parse(v.scheduled_at) <= now.getTime()) updateVideo(v.id, { status: "published", published_at: v.scheduled_at });
  const { syncOwnShorts, fetchMetrics, syncTrending } = await import("./youtube/research.js");
  await syncOwnShorts(); await syncTrending();
  const metrics = await fetchMetrics(sc.windowDays);
  const { ranked, immature } = rankVideos(metrics, { now, matureAfterDays: cfg.batches.matureAfterDays, weights: sc.weights });
  const { weeklyReport } = await import("./report/report.js");
  const file = weeklyReport(ranked, immature.length);
  log.info(`Weekly report: ${path.relative(ROOT, file)}`);

  const ours = ranked.filter((r) => videos().some((v) => v.youtube_id === r.videoId));
  const winner = pickWinner(ours, 3);
  if (!winner) { log.info(`Not enough mature Shorts yet (need 3 that are ${cfg.batches.matureAfterDays}+ days old). Next batch not planned.`); return null; }
  const already = db().prepare("SELECT id FROM batches WHERE kind = 'variants' AND parent_video_id = ?").get(winner.videoId);
  if (already) { log.info(`Winner ${winner.videoId} already has a variant batch.`); return null; }
  const wRow = videos().find((v) => v.youtube_id === winner.videoId)!;
  const batch = createBatch("variants", winner.videoId, `variants of ${wRow.id}`);
  const plan = planVariantBatch({ videoId: winner.videoId, brief: brief(wRow) }, cfg.batches.variantBatchSize, loadFormats(), { exploreShare: cfg.batches.exploreShare, seed: batch });
  plan.forEach((b, i) => {
    const id = `b${batch}-${String(i + 1).padStart(2, "0")}`;
    insertVideo(id, batch, b);
    if (b.tests) db().prepare("INSERT INTO variants (video_id, parent_video_id, variable, value, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, "parentVideoId" in b.tests ? b.tests.parentVideoId : null, b.tests.variable, b.tests.value, now.toISOString());
  });
  log.info(`Winner: ${wRow.id} (https://youtu.be/${winner.videoId}, score ${winner.score.toFixed(2)}). Planned batch ${batch}: ${plan.length} Shorts.`);
  return wRow.id;
}

export { getVideo };
