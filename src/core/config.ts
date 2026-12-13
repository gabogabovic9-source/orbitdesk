import fs from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8")) as T;
}

export interface LengthBucket { id: string; minSeconds: number; maxSeconds: number }
export interface Formats {
  formats: { id: string; label: string }[];
  hookTypes: { id: string; example: string }[];
  lengthBuckets: LengthBucket[];
  ctas: string[];
  visualStyles: string[];
  pacing: string[];
}
export interface PipelineConfig {
  channel: { name: string; niche: string; language: string; audience: string };
  schedule: { timezone: string; slots: string[]; maxPublishesPerDay: number; minLeadMinutes: number };
  youtube: {
    dailyQuotaUnits: number; uploadQuotaCost: number; reserveQuotaUnits: number; categoryId: string;
    selfDeclaredMadeForKids: boolean; containsSyntheticMedia: boolean; defaultLanguage: string;
    trending: { regions: string[]; categoryIds: string[]; maxDurationSeconds: number };
  };
  batches: { firstBatchSize: number; matureAfterDays: number; variantBatchSize: number; exploreShare: number; similarityThreshold: number };
  script: { hookMaxSeconds: number; hookToleranceSeconds: number; wordsPerSecond: number; maxSeconds: number; titleMaxChars: number };
  llm: { provider: "manual" | "gemini" | "anthropic"; gemini: { model: string }; anthropic: { model: string; effort: string } };
  tts: { engine: "kokoro" | "own"; voice: string; speed: number };
  whisper: { model: string };
  visuals: { sources: string[]; pexels: boolean };
}
export interface ScoringConfig { windowDays: number; weights: Record<string, number> }
export type Pricing = Record<string, Record<string, Record<string, number | string>>>;

export const loadPipeline = () => readJson<PipelineConfig>("config/pipeline.json");
export const loadScoring = () => readJson<ScoringConfig>("config/scoring.json");
export const loadPricing = () => readJson<Pricing>("config/pricing.json");
export const loadFormats = () => readJson<Formats>("config/formats.json");
