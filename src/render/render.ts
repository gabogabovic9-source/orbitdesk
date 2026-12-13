import path from "node:path";
import fs from "node:fs";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { ROOT } from "../core/config.js";
import type { ShortProps } from "../../remotion/types.js";

export const MEDIA_DIR = path.join(ROOT, "data", "media");
let served: string | null = null;

/** Bundles once per process; data/media is the public dir, so assets are `<videoId>/file`. */
async function serveUrl(): Promise<string> {
  if (served) return served;
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  served = await bundle({ entryPoint: path.join(ROOT, "remotion", "index.ts"), publicDir: MEDIA_DIR });
  return served;
}

export async function renderShort(props: ShortProps, outFile: string): Promise<void> {
  const url = await serveUrl();
  const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || null;
  const composition = await selectComposition({ serveUrl: url, id: "Short", inputProps: props, browserExecutable });
  if (composition.durationInFrames / composition.fps >= 180) throw new Error("Video must be under 3 minutes");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await renderMedia({
    composition, serveUrl: url, codec: "h264", outputLocation: outFile, inputProps: props, browserExecutable,
    chromiumOptions: { gl: "angle" }, concurrency: Number(process.env.RENDER_CONCURRENCY ?? 2),
  });
}
