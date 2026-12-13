import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { CaptionWord } from "./types";

/** Groups words into short "pages" (max 3 words, break on punctuation or pauses). */
export function paginate(words: CaptionWord[], maxWords = 3, gap = 0.35): CaptionWord[][] {
  const pages: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const endsSentence = /[.!?,:;]$/.test(w.word);
    if (cur.length >= maxWords || endsSentence || !next || next.start - w.end > gap) { pages.push(cur); cur = []; }
  });
  return pages;
}

export const Captions: React.FC<{ words: CaptionWord[] }> = ({ words }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const pages = paginate(words);
  const page = pages.find((p, i) => t >= p[0].start - 0.05 && t < (pages[i + 1]?.[0].start ?? p[p.length - 1].end + 0.6));
  if (!page) return null;
  const pop = interpolate(t - page[0].start, [0, 0.12], [0.85, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    // Kept in the middle band: away from the top bar, the bottom ~25% (title/buttons) and the right edge (like/comment icons).
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", paddingLeft: 70, paddingRight: 170, top: 520, bottom: 520 }}>
      <div style={{ transform: `scale(${pop})`, textAlign: "center", lineHeight: 1.1 }}>
        {page.map((w, i) => {
          const active = t >= w.start && t < w.end + 0.05;
          return (
            <span key={i} style={{
              fontFamily: "Inter, 'Helvetica Neue', Arial, sans-serif", fontWeight: 900, fontSize: 104,
              textTransform: "uppercase", color: active ? "#FFD23F" : "#FFFFFF", margin: "0 14px",
              WebkitTextStroke: "10px #000", paintOrder: "stroke fill", display: "inline-block",
              textShadow: "0 8px 24px rgba(0,0,0,0.6)",
            }}>{w.word.replace(/[,]$/, "")}</span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
