/** Free visuals from the official NASA Image and Video Library API (no key needed). */
import fs from "node:fs";
import path from "node:path";
import { log } from "../core/log.js";

export interface Visual { file: string; title: string; nasaId: string; credit: string }

export async function fetchNasaImages(keywords: string[], outDir: string, max = 4): Promise<Visual[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const found: Visual[] = [];
  for (const kw of keywords) {
    if (found.length >= max) break;
    try {
      const res = await fetch(`https://images-api.nasa.gov/search?q=${encodeURIComponent(kw)}&media_type=image&page_size=10`);
      if (!res.ok) continue;
      const data = (await res.json()) as { collection: { items: { href: string; data: { nasa_id: string; title: string; center?: string; secondary_creator?: string }[] }[] } };
      for (const item of data.collection.items) {
        if (found.length >= max) break;
        const d = item.data[0];
        if (found.some((f) => f.nasaId === d.nasa_id)) continue;
        const assets = (await (await fetch(item.href)).json()) as string[];
        const url = assets.find((u) => /~large\.jpg$/i.test(u)) ?? assets.find((u) => /~orig\.jpg$/i.test(u)) ?? assets.find((u) => /\.jpg$/i.test(u));
        if (!url) continue;
        const img = await fetch(url.replace(/^http:/, "https:"));
        if (!img.ok) continue;
        const bytes = Buffer.from(await img.arrayBuffer());
        if (bytes.length < 60_000) continue; // skip thumbnails: they look blurry at 1080x1920
        const file = path.join(outDir, `${found.length}.jpg`);
        fs.writeFileSync(file, bytes);
        found.push({ file, title: d.title, nasaId: d.nasa_id, credit: d.secondary_creator ?? d.center ?? "NASA" });
        break; // one image per keyword keeps variety
      }
    } catch (e) { log.warn(`NASA image search "${kw}" failed: ${(e as Error).message}`); }
  }
  return found;
}
