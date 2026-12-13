/** Pure script validation: hook in <= 2 s, one idea, CTA, length. */
import { z } from "zod";
import type { LengthBucket } from "./config.js";

export const ScriptSchema = z.object({
  idea: z.string().describe("The ONE idea of this Short, in one sentence"),
  title: z.string().describe("YouTube title, max ~70 characters, no hashtags"),
  hook: z.string().describe("First line, spoken in under 2 seconds"),
  body: z.array(z.string()).describe("Sentences after the hook, before the CTA"),
  cta: z.string().describe("Final call to action, one short sentence"),
  description: z.string().describe("2-3 sentence YouTube description"),
  tags: z.array(z.string()).describe("5-12 search tags without #"),
  visualKeywords: z.array(z.string()).describe("3-6 keywords to search the NASA image library"),
  needs3d: z.boolean().describe("true only if a 3D orbit/scale animation is essential"),
});
export type Script = z.infer<typeof ScriptSchema>;

export interface RuleOptions {
  hookMaxSeconds: number;
  wordsPerSecond: number;
  maxSeconds: number;
  titleMaxChars: number;
  bucket: LengthBucket;
  bannedPhrases?: string[];
}

export const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
export const narration = (s: Script) => [s.hook, ...s.body, s.cta].join(" ");
export const estimateSeconds = (s: Script, wps: number) => wordCount(narration(s)) / wps;

const CTA_VERBS = /\b(follow|subscribe|comment|save|share|watch|tell|like|drop)\b/i;
const MULTI_IDEA = /(;|\balso\b.*\band\b|\bsecond(ly)?\b|\banother (fact|thing)\b|\bplus\b)/i;

export function validateScript(s: Script, o: RuleOptions): string[] {
  const errors: string[] = [];
  const hookWords = wordCount(s.hook);
  const maxHookWords = Math.floor(o.hookMaxSeconds * o.wordsPerSecond);
  if (hookWords === 0) errors.push("hook is empty");
  else if (hookWords > maxHookWords) errors.push(`hook has ${hookWords} words; max ${maxHookWords} to be spoken within ${o.hookMaxSeconds}s`);

  if (!s.idea.trim()) errors.push("idea is empty");
  else if ((s.idea.match(/[.!?](\s|$)/g) ?? []).length > 1 || MULTI_IDEA.test(s.idea)) errors.push("idea must be ONE idea in one sentence");
  if (s.body.length === 0) errors.push("body is empty");
  const bodyText = s.body.join(" ");
  if (/\b(another (fact|thing)|fact (number|#)\s*2|second fact|next fact)\b/i.test(bodyText)) errors.push("body introduces a second idea");

  if (!s.cta.trim()) errors.push("CTA is missing");
  else {
    if (!CTA_VERBS.test(s.cta)) errors.push("CTA must ask for an action (follow/comment/save/share...)");
    if (wordCount(s.cta) > 14) errors.push("CTA is too long (max 14 words)");
  }

  const secs = estimateSeconds(s, o.wordsPerSecond);
  if (secs > o.maxSeconds) errors.push(`estimated ${secs.toFixed(0)}s exceeds the ${o.maxSeconds}s limit`);
  if (secs < o.bucket.minSeconds * 0.8 || secs > o.bucket.maxSeconds * 1.2)
    errors.push(`estimated ${secs.toFixed(0)}s is outside the ${o.bucket.id} bucket (${o.bucket.minSeconds}-${o.bucket.maxSeconds}s)`);

  const fullTitle = withShortsTag(s.title);
  if (fullTitle.length > o.titleMaxChars) errors.push(`title too long (${fullTitle.length} > ${o.titleMaxChars} incl. #Shorts)`);
  if (s.tags.join(",").length > 450) errors.push("tags too long (YouTube limit is ~500 characters)");

  const text = [s.title, narration(s), s.description].join(" ").toLowerCase();
  for (const p of o.bannedPhrases ?? []) if (p && text.includes(p.toLowerCase())) errors.push(`contains banned phrase "${p}"`);
  return errors;
}

/** After TTS + Whisper: does the hook actually finish within the limit? */
export function hookTimingError(
  words: { word: string; start: number; end: number }[],
  hook: string,
  hookMaxSeconds: number,
  toleranceSeconds = 0.3,
): string | null {
  const n = wordCount(hook);
  if (n === 0 || words.length === 0) return "no words to check";
  const last = words[Math.min(n, words.length) - 1];
  return last.end <= hookMaxSeconds + toleranceSeconds
    ? null
    : `hook ends at ${last.end.toFixed(2)}s (limit ${hookMaxSeconds}s)`;
}

export function withShortsTag(title: string): string {
  return /#shorts\b/i.test(title) ? title : `${title.trim()} #Shorts`;
}

export function buildDescription(s: Script, extra = ""): string {
  const body = s.description.trim();
  const tagLine = /#shorts\b/i.test(body) ? "" : "\n\n#Shorts";
  return `${body}${extra ? "\n\n" + extra : ""}${tagLine}`;
}

/** Parses "## Banned phrases" bullet list from the style guide. */
export function bannedPhrasesFromStyle(md: string): string[] {
  const m = md.match(/##\s*Banned[^\n]*\n([\s\S]*?)(\n##\s|$)/i);
  if (!m) return [];
  return m[1].split("\n").map((l) => l.replace(/^\s*[-*]\s*/, "").replace(/^["']|["']$/g, "").trim()).filter(Boolean);
}
