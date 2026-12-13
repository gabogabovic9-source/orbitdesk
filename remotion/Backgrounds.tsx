import { AbsoluteFill, Img, interpolate, random, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

export const Starfield: React.FC = () => {
  const frame = useCurrentFrame();
  const stars = new Array(220).fill(0).map((_, i) => ({
    x: random(`x${i}`) * 1080, y: random(`y${i}`) * 1920, r: 1 + random(`r${i}`) * 3, tw: random(`t${i}`),
  }));
  return (
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 30%, #1b2a5c 0%, #070b1d 60%, #000 100%)" }}>
      <svg width={1080} height={1920}>
        {stars.map((s, i) => (
          <circle key={i} cx={s.x} cy={(s.y + frame * 0.6 * s.r) % 1920} r={s.r}
            fill="#fff" opacity={0.4 + 0.6 * Math.abs(Math.sin(frame / 20 + s.tw * 6))} />
        ))}
      </svg>
    </AbsoluteFill>
  );
};

/** Slow zoom/pan over each image with cross-fades. */
export const KenBurns: React.FC<{ images: string[]; fast: boolean }> = ({ images, fast }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  if (!images.length) return <Starfield />;
  const per = durationInFrames / images.length;
  const fade = Math.min(15, per / 3);
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {images.map((src, i) => {
        const start = i * per, local = frame - start;
        const opacity = interpolate(local, [-fade, 0, per, per + fade], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        if (opacity <= 0) return null;
        const zoom = interpolate(local, [0, per], [1.08, fast ? 1.3 : 1.18]);
        const dx = (i % 2 ? -1 : 1) * interpolate(local, [0, per], [0, 40]);
        return (
          <AbsoluteFill key={src} style={{ opacity }}>
            <Img src={staticFile(src)} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom}) translateX(${dx}px)` }} />
          </AbsoluteFill>
        );
      })}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.1) 40%, rgba(0,0,0,0.55) 100%)" }} />
    </AbsoluteFill>
  );
};
