import "dotenv/config";

/** Every variable that holds a secret. Values are never printed. */
export const SECRET_VARS = [
  "GOOGLE_CLIENT_SECRET",
  "YOUTUBE_REFRESH_TOKEN",
  "GEMINI_API_KEY",
  "ANTHROPIC_API_KEY",
  "NASA_API_KEY",
  "PEXELS_API_KEY",
] as const;

export function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing ${name} in .env (see .env.example)`);
  }
  return v;
}

export function monthlyBudgetUsd(): number {
  const n = Number(process.env.MONTHLY_BUDGET_USD ?? "0");
  if (!Number.isFinite(n) || n < 0) throw new Error("MONTHLY_BUDGET_USD must be a number >= 0");
  return n;
}

const TOKEN_PATTERNS = [
  /AIza[0-9A-Za-z_\-]{20,}/g, // Google API keys
  /sk-ant-[0-9A-Za-z_\-]{10,}/g, // Anthropic keys
  /sk-[0-9A-Za-z_\-]{20,}/g, // OpenAI-style keys
  /ya29\.[0-9A-Za-z_\-.]+/g, // Google access tokens
  /1\/\/[0-9A-Za-z_\-]{20,}/g, // Google refresh tokens
  /GOCSPX-[0-9A-Za-z_\-]+/g, // Google client secrets
];

/** Masks known secret values and secret-looking strings. */
export function redact(text: string, extraSecrets: string[] = []): string {
  let out = text;
  const known = [
    ...SECRET_VARS.map((k) => process.env[k]).filter((v): v is string => !!v && v.length >= 6),
    ...extraSecrets.filter((v) => v.length >= 6),
  ];
  for (const s of known) out = out.split(s).join("[REDACTED]");
  for (const re of TOKEN_PATTERNS) out = out.replace(re, "[REDACTED]");
  return out;
}
