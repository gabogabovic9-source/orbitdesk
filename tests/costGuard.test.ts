import { describe, expect, it } from "vitest";
import { assertWithinBudget, BudgetExceededError, estimateRun } from "../src/core/costGuard.js";

const pricing = {
  llm: { gemini: { perScript: 0 }, anthropic: { perScript: 0.04 } },
  tts: { kokoro: { perMinute: 0 }, paid: { perMinute: 0.3 } },
  whisper: { local: { perMinute: 0 } },
  render: { local: { perVideo: 0 } },
  visuals: { nasa: { perVideo: 0 } },
};

describe("cost guard", () => {
  it("free stack costs $0 and always runs, even with a $0 budget", () => {
    const e = estimateRun({ scripts: 65, audioMinutes: 50, renders: 65, llmProvider: "gemini", ttsEngine: "kokoro", visualSource: "nasa" }, pricing);
    expect(e.total).toBe(0);
    expect(() => assertWithinBudget({ estimate: e.total, monthToDate: 0, budget: 0 })).not.toThrow();
  });
  it("estimates paid stages", () => {
    const e = estimateRun({ scripts: 15, audioMinutes: 10, renders: 15, llmProvider: "anthropic", ttsEngine: "paid", visualSource: "nasa" }, pricing);
    expect(e.breakdown.script).toBeCloseTo(0.6);
    expect(e.breakdown.voice).toBeCloseTo(3);
    expect(e.total).toBeCloseTo(3.6);
  });
  it("stops a run that would exceed the monthly budget", () => {
    expect(() => assertWithinBudget({ estimate: 3, monthToDate: 8, budget: 10 })).toThrow(BudgetExceededError);
    expect(() => assertWithinBudget({ estimate: 2, monthToDate: 8, budget: 10 })).not.toThrow();
  });
  it("blocks any paid call on a $0 budget", () => {
    expect(() => assertWithinBudget({ estimate: 0.01, monthToDate: 0, budget: 0 })).toThrow(/stopped before any paid call/);
  });
  it("treats unknown providers as free-of-price-data (0) rather than crashing", () => {
    expect(estimateRun({ scripts: 3, llmProvider: "unknown", ttsEngine: "kokoro", visualSource: "nasa" }, pricing).total).toBe(0);
  });
});
