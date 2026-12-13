import { describe, expect, it } from "vitest";
import { bannedPhrasesFromStyle, buildDescription, hookTimingError, validateScript, withShortsTag, type Script } from "../src/core/scriptRules.js";

const bucket = { id: "short", minSeconds: 15, maxSeconds: 25 };
const opts = { hookMaxSeconds: 2, wordsPerSecond: 2.8, maxSeconds: 179, titleMaxChars: 100, bucket };
const good: Script = {
  idea: "Space is silent because sound needs a medium to travel through.",
  title: "Why space is totally silent",
  hook: "Space has no sound.",
  body: [
    "Sound is just molecules bumping into each other.",
    "In the vacuum of space there are almost no molecules to bump.",
    "So even a giant explosion right next to you would make no noise at all.",
    "Astronauts talk by radio, which uses light-speed waves instead.",
  ],
  cta: "Follow for one space fact a day.",
  description: "Why can't you hear anything in space? Here's the physics in 20 seconds.",
  tags: ["space", "physics", "vacuum"],
  visualKeywords: ["astronaut", "spacewalk"],
  needs3d: false,
};

describe("script rules", () => {
  it("accepts a valid script", () => {
    expect(validateScript(good, opts)).toEqual([]);
  });
  it("rejects a hook that takes longer than 2 seconds", () => {
    const e = validateScript({ ...good, hook: "Have you ever wondered why it is that space is so quiet?" }, opts);
    expect(e.join()).toMatch(/hook has 12 words; max 5/);
  });
  it("requires a CTA with an action", () => {
    expect(validateScript({ ...good, cta: "" }, opts).join()).toMatch(/CTA is missing/);
    expect(validateScript({ ...good, cta: "Space is cool." }, opts).join()).toMatch(/must ask for an action/);
  });
  it("rejects more than one idea", () => {
    expect(validateScript({ ...good, idea: "Space is silent. Also stars twinkle." }, opts).join()).toMatch(/ONE idea/);
    expect(validateScript({ ...good, body: [...good.body, "Here's another fact: Venus spins backwards."] }, opts).join()).toMatch(/second idea/);
  });
  it("enforces the length bucket and the 3-minute cap", () => {
    const long = { ...good, body: Array(80).fill("This sentence adds a lot more words to the script.") };
    const e = validateScript(long, opts).join();
    expect(e).toMatch(/exceeds the 179s limit/);
    expect(e).toMatch(/outside the short bucket/);
  });
  it("checks title length including #Shorts and banned phrases", () => {
    expect(validateScript({ ...good, title: "x".repeat(95) }, opts).join()).toMatch(/title too long/);
    expect(validateScript(good, { ...opts, bannedPhrases: ["totally silent"] }).join()).toMatch(/banned phrase/);
  });
  it("verifies real hook timing from Whisper words", () => {
    const words = [{ word: "Space", start: 0, end: 0.4 }, { word: "has", start: 0.4, end: 0.6 }, { word: "no", start: 0.6, end: 0.8 }, { word: "sound.", start: 0.8, end: 1.3 }];
    expect(hookTimingError(words, "Space has no sound.", 2)).toBeNull();
    const slow = words.map((w) => ({ ...w, end: w.end * 2 }));
    expect(hookTimingError(slow, "Space has no sound.", 2)).toMatch(/hook ends at 2.60s/);
  });
  it("adds #Shorts once", () => {
    expect(withShortsTag("Hi")).toBe("Hi #Shorts");
    expect(withShortsTag("Hi #shorts")).toBe("Hi #shorts");
    expect(buildDescription(good)).toMatch(/#Shorts$/);
  });
  it("reads banned phrases from the style guide", () => {
    const md = "# Style\n## Banned phrases\n- \"smash that like\"\n- in this video\n## Other\n- x";
    expect(bannedPhrasesFromStyle(md)).toEqual(["smash that like", "in this video"]);
  });
});
