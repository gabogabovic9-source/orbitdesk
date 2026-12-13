import { describe, expect, it } from "vitest";
import { alignScript } from "../src/core/align.js";

const w = (word: string, start: number, end: number) => ({ word, start, end });

describe("caption alignment", () => {
  it("keeps exact script words and joins split words", () => {
    const heard = [w("These", 0, 0.2), w("pillars", 0.2, 0.44), w("are", 0.44, 0.78), w("light", 0.78, 1.02), w("years", 1.02, 1.34), w("tall.", 1.34, 1.7)];
    const a = alignScript("These pillars are light-years tall.", heard, 2);
    expect(a.map((x) => x.word)).toEqual(["These", "pillars", "are", "light-years", "tall."]);
    expect(a[3]).toEqual({ word: "light-years", start: 0.78, end: 1.34 });
  });
  it("interpolates misheard or missing words", () => {
    const heard = [w("The", 0, 0.2), w("sun", 0.2, 0.5), w("is", 1.1, 1.3), w("white.", 1.3, 1.7)];
    const a = alignScript("The Sun really is white.", heard, 2);
    expect(a[2].word).toBe("really");
    expect(a[2].start).toBeCloseTo(0.5);
    expect(a[2].end).toBeCloseTo(1.1);
    expect(a.map((x) => x.start)).toEqual([...a.map((x) => x.start)].sort((p, q) => p - q));
  });
  it("fills leading words Whisper dropped", () => {
    const heard = [w("This", 1.9, 2.5), w("is", 2.5, 2.7)];
    const a = alignScript("Wow. This is", heard, 3);
    expect(a[0]).toMatchObject({ word: "Wow.", start: 0 });
    expect(a[1].start).toBe(1.9);
  });
  it("matches numbers with punctuation", () => {
    const a = alignScript("about 6,500 years", [w("about", 0, 0.3), w("6,500", 0.3, 0.9), w("years", 0.9, 1.2)], 1.2);
    expect(a[1]).toEqual({ word: "6,500", start: 0.3, end: 0.9 });
  });
});
