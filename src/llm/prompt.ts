import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ROOT, type Formats, type PipelineConfig } from "../core/config.js";
import type { Brief } from "../core/batchPlan.js";
import { ScriptSchema } from "../core/scriptRules.js";

export function styleGuide(): string {
  const p = path.join(ROOT, "voice", "style.md");
  if (!fs.existsSync(p)) throw new Error("voice/style.md not found - write your style guide first");
  return fs.readFileSync(p, "utf8");
}

export const scriptJsonSchema = () => z.toJSONSchema(ScriptSchema);

export function buildPrompt(o: {
  brief: Brief; cfg: PipelineConfig; formats: Formats; style: string;
  usedIdeas: string[]; trendingTitles: string[]; parentScript?: string; feedback?: string[];
}): { system: string; user: string } {
  const f = o.formats;
  const fmt = f.formats.find((x) => x.id === o.brief.format);
  const hook = f.hookTypes.find((x) => x.id === o.brief.hookType);
  const len = f.lengthBuckets.find((x) => x.id === o.brief.lengthBucket)!;
  const wps = o.cfg.script.wordsPerSecond;
  const maxHookWords = Math.floor(o.cfg.script.hookMaxSeconds * wps);
  const system = [
    `You write YouTube Shorts scripts for the channel "${o.cfg.channel.name}".`,
    `Niche: ${o.cfg.channel.niche}. Audience: ${o.cfg.channel.audience}. Language: English.`,
    "Follow the creator's style guide exactly:",
    "<style_guide>", o.style.trim(), "</style_guide>",
    "Facts must be accurate and checkable; if unsure about a number, round it or leave it out.",
    "Return ONLY JSON matching the schema.",
  ].join("\n");
  const user = [
    `Format: ${fmt?.label ?? o.brief.format}.`,
    `Hook type: ${o.brief.hookType} (example: "${hook?.example ?? ""}"). The hook must be at most ${maxHookWords} words so it is spoken within ${o.cfg.script.hookMaxSeconds} seconds.`,
    `Length: ${len.minSeconds}-${len.maxSeconds} seconds when read at ${wps} words/second, i.e. about ${Math.round(len.minSeconds * wps)}-${Math.round(len.maxSeconds * wps)} words in total (hook + body + CTA).`,
    `Exactly ONE idea. No lists of facts, no "another fact".`,
    `Pacing: ${o.brief.pacing}. Visual style: ${o.brief.visualStyle}.`,
    `End with this call to action (you may adapt the wording slightly): "${o.brief.cta}"`,
    o.brief.note ? `Constraint: ${o.brief.note}` : "",
    o.parentScript ? `Winning script to base this on:\n<winner>\n${o.parentScript}\n</winner>` : "",
    o.usedIdeas.length ? `Ideas already used (do NOT repeat):\n${o.usedIdeas.map((x) => "- " + x).join("\n")}` : "",
    o.trendingTitles.length ? `For inspiration only (do not copy), titles of currently popular short videos:\n${o.trendingTitles.slice(0, 20).map((x) => "- " + x).join("\n")}` : "",
    o.feedback?.length ? `Your previous attempt failed these checks; fix them:\n${o.feedback.map((x) => "- " + x).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return { system, user };
}
