import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { nearDuplicate, planExplorationBatch, planVariantBatch, similarity } from "../src/core/batchPlan.js";

const formats = JSON.parse(fs.readFileSync("config/formats.json", "utf8"));

describe("batch planning", () => {
  it("exploration batch of 15 covers every format, hook type and length", () => {
    const b = planExplorationBatch(15, formats);
    expect(b).toHaveLength(15);
    for (const key of ["format", "hookType", "lengthBucket"] as const) {
      const counts = new Map<string, number>();
      for (const x of b) counts.set(x[key], (counts.get(x[key]) ?? 0) + 1);
      const src = key === "format" ? formats.formats : key === "hookType" ? formats.hookTypes : formats.lengthBuckets;
      expect(counts.size).toBe(src.length);
      expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
    }
    const combos = new Set(b.map((x) => `${x.format}/${x.hookType}/${x.lengthBucket}`));
    expect(combos.size).toBe(15);
  });

  it("is deterministic for a seed", () => {
    expect(planExplorationBatch(15, formats, 3)).toEqual(planExplorationBatch(15, formats, 3));
  });

  it("variant batch: 50 items, each variant changes exactly one variable vs the winner", () => {
    const winner = { videoId: "W", brief: planExplorationBatch(1, formats)[0] };
    const b = planVariantBatch(winner, 50, formats, { exploreShare: 0.2 });
    expect(b).toHaveLength(50);
    const variants = b.filter((x) => x.tests && x.tests.variable !== "explore");
    expect(variants).toHaveLength(40);
    const fields = ["format", "hookType", "lengthBucket", "cta", "visualStyle", "pacing"] as const;
    for (const v of variants) {
      const changed = fields.filter((f) => v[f] !== winner.brief[f]);
      expect(changed.length).toBeLessThanOrEqual(1);
      expect(v.tests && "parentVideoId" in v.tests && v.tests.parentVideoId).toBe("W");
    }
    expect(variants.filter((v) => v.tests?.variable === "topic").length).toBe(16);
  });

  it("detects near-duplicate scripts", () => {
    const a = "space has no sound because sound needs air to travel through";
    expect(similarity(a, a)).toBe(1);
    expect(similarity(a, "venus spins backwards and a day there lasts longer than its year")).toBe(0);
    expect(nearDuplicate(a + " at all", [{ id: "x", text: a }], 0.55)?.id).toBe("x");
    expect(nearDuplicate("completely different words here", [{ id: "x", text: a }], 0.55)).toBeNull();
  });
});
