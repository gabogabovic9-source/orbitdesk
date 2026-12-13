import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT } from "../core/config.js";
import { env } from "../core/secrets.js";
import { ScriptSchema, type Script } from "../core/scriptRules.js";
import { scriptJsonSchema } from "./prompt.js";

export interface ScriptWriter {
  name: "manual" | "gemini" | "anthropic";
  write(prompt: { system: string; user: string }, videoId: string): Promise<Script | null>;
}

const parse = (text: string): Script => {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  return ScriptSchema.parse(JSON.parse(cleaned));
};

/** Free: writes the prompt to a file; you paste it into ChatGPT/Claude and save the JSON reply next to it. */
export function manualWriter(batch: number): ScriptWriter {
  const dir = path.join(ROOT, "data", "prompts", `batch-${batch}`);
  return {
    name: "manual",
    async write(p, id) {
      fs.mkdirSync(dir, { recursive: true });
      const answer = path.join(dir, `${id}.json`);
      if (fs.existsSync(answer)) return parse(fs.readFileSync(answer, "utf8"));
      fs.writeFileSync(path.join(dir, `${id}.prompt.md`),
        `${p.system}\n\n---\n\n${p.user}\n\n---\nReply with JSON only, matching this schema:\n${JSON.stringify(scriptJsonSchema(), null, 2)}\n`);
      return null; // pending: user pastes the reply into <id>.json
    },
  };
}

/** Gemini API free tier (AI Studio key). Key is sent in a header, never in the URL. */
export function geminiWriter(model: string): ScriptWriter {
  return {
    name: "gemini",
    async write(p) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: p.system }] },
          contents: [{ role: "user", parts: [{ text: p.user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.9 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = data.candidates?.[0]?.content?.parts?.map((x) => x.text ?? "").join("") ?? "";
      return parse(text);
    },
  };
}

/** Claude API (paid; counted by the cost guard). */
export function anthropicWriter(model: string, effort: string): ScriptWriter {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from .env / environment
  return {
    name: "anthropic",
    async write(p) {
      // Server-side fallback: if a safety classifier declines, the API retries on a fallback model.
      const response = await client.beta.messages.create({
        model,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        max_tokens: 16000,
        system: p.system,
        messages: [{ role: "user", content: p.user }],
        output_config: {
          effort: effort as "low" | "medium" | "high",
          format: { type: "json_schema", schema: scriptJsonSchema() as Record<string, unknown> },
        },
      });
      if (response.stop_reason === "refusal") throw new Error("Claude declined this request; edit the brief and retry");
      const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      return parse(text);
    },
  };
}
