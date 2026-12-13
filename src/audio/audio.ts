import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../core/config.js";

export function python(): string {
  if (process.env.PYTHON) return process.env.PYTHON;
  const venv = process.platform === "win32" ? path.join(ROOT, ".venv", "Scripts", "python.exe") : path.join(ROOT, ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : "python3";
}

export interface Word { word: string; start: number; end: number; probability?: number }
export interface Captions { duration: number; words: Word[] }

export function synthesize(text: string, outWav: string, voice: string, speed: number): number {
  const txt = outWav.replace(/\.wav$/, ".txt");
  fs.writeFileSync(txt, text);
  const out = execFileSync(python(), [path.join(ROOT, "py", "tts.py"), "--text-file", txt, "--out", outWav, "--voice", voice, "--speed", String(speed), "--models", path.join(ROOT, "models")], { encoding: "utf8" });
  return Number(out.trim().split("\n").pop());
}

export function transcribe(wav: string, outJson: string, model: string, prompt?: string): Captions {
  const args = [path.join(ROOT, "py", "transcribe.py"), "--audio", wav, "--out", outJson, "--model", model];
  if (prompt) args.push("--prompt", prompt.slice(0, 800));
  execFileSync(python(), args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(fs.readFileSync(outJson, "utf8")) as Captions;
}
