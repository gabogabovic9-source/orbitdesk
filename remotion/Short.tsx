import { AbsoluteFill, Audio, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Captions } from "./Captions";
import { KenBurns, Starfield } from "./Backgrounds";
import { Orbit3D } from "./Orbit3D";
import type { ShortProps } from "./types";

export const Short: React.FC<ShortProps> = (p) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const use3d = p.needs3d || p.visualStyle === "orbit_3d";
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {p.visualStyle === "nasa_photo_kenburns" ? <KenBurns images={p.images} fast={p.pacing === "fast"} /> : <Starfield />}
      {use3d ? <Orbit3D /> : null}
      {p.audio ? <Audio src={staticFile(p.audio)} /> : null}
      <Captions words={p.words} />
      {/* progress bar */}
      <div style={{ position: "absolute", top: 0, left: 0, height: 10, backgroundColor: "#FFD23F",
        width: `${interpolate(frame, [0, durationInFrames], [0, 100])}%` }} />
      {p.credit ? (
        <div style={{ position: "absolute", top: 40, left: 40, color: "rgba(255,255,255,0.75)", fontSize: 26, fontFamily: "Arial" }}>{p.credit}</div>
      ) : null}
    </AbsoluteFill>
  );
};
