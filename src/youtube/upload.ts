import fs from "node:fs";
import { yt } from "./client.js";
import { loadPipeline } from "../core/config.js";

export async function uploadScheduled(o: {
  file: string; title: string; description: string; tags: string[]; publishAt: string;
}): Promise<string> {
  const cfg = loadPipeline().youtube;
  const res = await yt().videos.insert({
    part: ["snippet", "status"],
    notifySubscribers: true,
    requestBody: {
      snippet: {
        title: o.title, description: o.description, tags: o.tags, categoryId: cfg.categoryId,
        defaultLanguage: cfg.defaultLanguage, defaultAudioLanguage: cfg.defaultLanguage,
      },
      status: {
        privacyStatus: "private", // required for scheduling; YouTube makes it public at publishAt
        publishAt: o.publishAt,
        selfDeclaredMadeForKids: cfg.selfDeclaredMadeForKids,
        containsSyntheticMedia: cfg.containsSyntheticMedia, // altered/synthetic content disclosure
      },
    },
    media: { body: fs.createReadStream(o.file) },
  });
  if (!res.data.id) throw new Error("Upload returned no video id");
  return res.data.id;
}
