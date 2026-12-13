/** Pure batch planning: exploration batch, variant batch, similarity. */
import type { Formats } from "./config.js";

export interface Brief {
  format: string;
  hookType: string;
  lengthBucket: string;
  cta: string;
  visualStyle: string;
  pacing: string;
  /** For variants: the single variable changed vs the parent, and its new value. */
  tests?: { variable: VariantVariable; value: string; parentVideoId: string } | { variable: "explore"; value: string };
  /** Free-text constraint for the script writer (e.g. "new topic, same format"). */
  note?: string;
}

export type VariantVariable = "topic" | "hook_wording" | "hook_type" | "length" | "cta" | "visual_style" | "pacing";

/** Deterministic PRNG (mulberry32) so plans are reproducible and testable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(arr: T[], r: () => number) => arr[Math.floor(r() * arr.length)];

/**
 * Exploration batch: spreads briefs evenly across format x hookType x length,
 * so batch 1 actually tests different things instead of 15 guesses at one idea.
 */
export function planExplorationBatch(count: number, f: Formats, seed = 1): Brief[] {
  const r = rng(seed);
  const F = f.formats.length, H = f.hookTypes.length, L = f.lengthBuckets.length;
  const out: Brief[] = [];
  for (let i = 0; i < count; i++) {
    const format = f.formats[i % F].id;
    // format = i mod F and hook = i mod H give unique pairs when F and H are coprime
    // (5 x 3 = 15); length cycles once per full pass over the formats.
    const hookType = f.hookTypes[i % H].id;
    const lengthBucket = f.lengthBuckets[Math.floor(i / F) % L].id;
    out.push({
      format, hookType, lengthBucket,
      cta: f.ctas[i % f.ctas.length],
      visualStyle: format === "image_explained" ? "nasa_photo_kenburns" : pick(f.visualStyles, r),
      pacing: pick(f.pacing, r),
      tests: { variable: "explore", value: `${format}/${hookType}/${lengthBucket}` },
    });
  }
  return out;
}

const VARIANT_MIX: [VariantVariable, number][] = [
  ["topic", 0.4], // substance changes most often: avoids repetitive-content risk
  ["hook_wording", 0.15],
  ["hook_type", 0.1],
  ["length", 0.1],
  ["cta", 0.1],
  ["visual_style", 0.1],
  ["pacing", 0.05],
];

/**
 * Variant batch: (1 - exploreShare) of the items copy the winner and change
 * exactly ONE variable each; the rest keep exploring other formats.
 */
export function planVariantBatch(
  winner: { videoId: string; brief: Brief },
  total: number,
  f: Formats,
  opts: { exploreShare: number; seed?: number },
): Brief[] {
  const r = rng(opts.seed ?? 7);
  const exploreN = Math.round(total * opts.exploreShare);
  const variantN = total - exploreN;
  const out: Brief[] = [];

  // Deterministic allocation by largest remainder, so the mix is exact.
  const raw = VARIANT_MIX.map(([v, w]) => ({ v, n: w * variantN }));
  const alloc = raw.map((x) => ({ v: x.v, n: Math.floor(x.n), rem: x.n - Math.floor(x.n) }));
  let left = variantN - alloc.reduce((a, x) => a + x.n, 0);
  for (const x of [...alloc].sort((a, b) => b.rem - a.rem)) if (left-- > 0) x.n++;

  const others = <T extends { id: string } | string>(arr: T[], current: string) =>
    arr.map((x) => (typeof x === "string" ? x : x.id)).filter((x) => x !== current);

  for (const { v, n } of alloc) {
    for (let i = 0; i < n; i++) {
      const b: Brief = { ...winner.brief };
      delete b.tests; delete b.note;
      let value: string;
      switch (v) {
        case "topic": value = `new topic #${i + 1}`; b.note = "Same format, hook type, length and style as the winner, but a DIFFERENT topic/idea."; break;
        case "hook_wording": value = `rewording #${i + 1}`; b.note = "Same topic and idea as the winner; write a different opening hook line of the same hook type."; break;
        case "hook_type": value = pick(others(f.hookTypes, b.hookType), r) ?? b.hookType; b.hookType = value; b.note = "Same topic as the winner; only the hook type changes."; break;
        case "length": value = pick(others(f.lengthBuckets, b.lengthBucket), r) ?? b.lengthBucket; b.lengthBucket = value; b.note = "Same topic as the winner; only the length changes."; break;
        case "cta": value = pick(others(f.ctas, b.cta), r) ?? b.cta; b.cta = value; b.note = "Same topic as the winner; only the CTA changes."; break;
        case "visual_style": value = pick(others(f.visualStyles, b.visualStyle), r) ?? b.visualStyle; b.visualStyle = value; b.note = "Same script approach as the winner; only the visual style changes."; break;
        case "pacing": value = pick(others(f.pacing, b.pacing), r) ?? b.pacing; b.pacing = value; b.note = "Same topic as the winner; only the pacing changes."; break;
      }
      b.tests = { variable: v, value, parentVideoId: winner.videoId };
      out.push(b);
    }
  }
  const explore = planExplorationBatch(exploreN, f, (opts.seed ?? 7) + 101).map((b) => ({
    ...b, note: "Exploration: keep testing formats other than the current winner.",
  }));
  return [...out, ...explore];
}

function shingles(text: string, n = 3): Set<string> {
  const w = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const s = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) s.add(w.slice(i, i + n).join(" "));
  if (w.length < n && w.length) s.add(w.join(" "));
  return s;
}

/** Jaccard similarity of word 3-shingles, 0..1. */
export function similarity(a: string, b: string): number {
  const A = shingles(a), B = shingles(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Returns the existing text most similar to `candidate` if above threshold. */
export function nearDuplicate(candidate: string, existing: { id: string; text: string }[], threshold: number) {
  let best: { id: string; score: number } | null = null;
  for (const e of existing) {
    const s = similarity(candidate, e.text);
    if (!best || s > best.score) best = { id: e.id, score: s };
  }
  return best && best.score >= threshold ? best : null;
}
