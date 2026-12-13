/**
 * Aligns the known script text to Whisper's word timestamps, so captions always show
 * the exact script words (spelling, numbers, hyphenation) with Whisper's timing.
 * Unmatched words are interpolated between their matched neighbours.
 */
export interface TimedWord { word: string; start: number; end: number }

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function alignScript(script: string, heard: TimedWord[], duration: number): TimedWord[] {
  const words = script.split(/\s+/).filter(Boolean);
  const hk = heard.map((w) => key(w.word));
  const out: (TimedWord | null)[] = [];
  let j = 0;
  for (const w of words) {
    const k = key(w);
    let hit: TimedWord | null = null;
    // Look a few heard words ahead (Whisper may insert/skip) and join up to 3 pieces ("light"+"years").
    search: for (let skip = 0; skip < 4 && j + skip < heard.length; skip++) {
      let joined = "";
      for (let n = 0; n < 3 && j + skip + n < heard.length; n++) {
        joined += hk[j + skip + n];
        if (joined === k && k) {
          hit = { word: w, start: heard[j + skip].start, end: heard[j + skip + n].end };
          j = j + skip + n + 1;
          break search;
        }
        if (!k.startsWith(joined)) break;
      }
    }
    out.push(hit);
  }
  // Interpolate runs of unmatched words.
  const res: TimedWord[] = [];
  for (let i = 0; i < out.length; ) {
    if (out[i]) { res.push(out[i]!); i++; continue; }
    let e = i;
    while (e < out.length && !out[e]) e++;
    const from = i > 0 ? res[res.length - 1].end : 0;
    const to = e < out.length ? out[e]!.start : Math.max(from, duration);
    const step = Math.max(0.05, (to - from) / (e - i));
    for (let x = i; x < e; x++) {
      const s = from + (x - i) * step;
      res.push({ word: words[x], start: s, end: Math.min(s + step, Math.max(to, s + 0.05)) });
    }
    i = e;
  }
  return res;
}
