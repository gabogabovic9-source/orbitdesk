/** Pure cost estimation and budget checks. The ledger lives in the DB. */
import type { Pricing } from "./config.js";

export class BudgetExceededError extends Error {
  constructor(public readonly estimate: number, public readonly monthToDate: number, public readonly budget: number, public readonly breakdown: Record<string, number>) {
    super(
      `Run stopped before any paid call: estimate $${estimate.toFixed(2)} + month-to-date $${monthToDate.toFixed(2)} ` +
        `> monthly budget $${budget.toFixed(2)}. Breakdown: ${JSON.stringify(breakdown)}`,
    );
    this.name = "BudgetExceededError";
  }
}

export interface RunShape {
  scripts?: number; // LLM calls
  audioMinutes?: number; // TTS + Whisper
  renders?: number;
  llmProvider: string;
  ttsEngine: string;
  visualSource: string;
}

const num = (v: unknown) => (typeof v === "number" ? v : 0);

export function estimateRun(shape: RunShape, pricing: Pricing): { total: number; breakdown: Record<string, number> } {
  const b: Record<string, number> = {
    script: (shape.scripts ?? 0) * num(pricing.llm?.[shape.llmProvider]?.perScript),
    voice: (shape.audioMinutes ?? 0) * num(pricing.tts?.[shape.ttsEngine]?.perMinute),
    transcribe: (shape.audioMinutes ?? 0) * num(pricing.whisper?.local?.perMinute),
    render: (shape.renders ?? 0) * num(pricing.render?.local?.perVideo),
    visuals: (shape.renders ?? 0) * num(pricing.visuals?.[shape.visualSource]?.perVideo),
  };
  const total = Math.round(Object.values(b).reduce((a, c) => a + c, 0) * 10000) / 10000;
  return { total, breakdown: b };
}

/** Throws BudgetExceededError if this run would push the month over budget. */
export function assertWithinBudget(o: { estimate: number; monthToDate: number; budget: number; breakdown?: Record<string, number> }): void {
  if (o.estimate <= 0) return; // free runs always allowed
  if (o.monthToDate + o.estimate > o.budget + 1e-9) {
    throw new BudgetExceededError(o.estimate, o.monthToDate, o.budget, o.breakdown ?? {});
  }
}

export function monthKey(t: Date): string {
  return t.toISOString().slice(0, 7);
}
