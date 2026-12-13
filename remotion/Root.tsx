import { Composition } from "remotion";
import { Short } from "./Short";
import type { ShortProps } from "./types";

const demo: ShortProps = {
  audio: null, images: [], durationInSeconds: 6, hook: "Space has no sound.", visualStyle: "orbit_3d",
  needs3d: true, pacing: "fast", credit: "",
  words: "Space has no sound. Sound needs air to travel. Follow for more."
    .split(" ").map((w, i) => ({ word: w, start: i * 0.42, end: i * 0.42 + 0.38 })),
};

export const Root = () => (
  <Composition
    id="Short"
    component={Short}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={demo}
    calculateMetadata={({ props }) => ({ durationInFrames: Math.max(30, Math.ceil(props.durationInSeconds * 30)) })}
  />
);
