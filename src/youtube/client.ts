import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { OAuth2Client } from "google-auth-library";
import { youtube } from "@googleapis/youtube";
import { youtubeAnalytics } from "@googleapis/youtubeanalytics";
import { ROOT } from "../core/config.js";
import { env } from "../core/secrets.js";
import { log } from "../core/log.js";

export const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

const PORT = Number(process.env.OAUTH_LOOPBACK_PORT ?? 53682);
const REDIRECT = `http://127.0.0.1:${PORT}/oauth2callback`;

export function oauthClient(): OAuth2Client {
  const c = new OAuth2Client({ clientId: env("GOOGLE_CLIENT_ID"), clientSecret: env("GOOGLE_CLIENT_SECRET"), redirectUri: REDIRECT });
  const refresh = process.env.YOUTUBE_REFRESH_TOKEN;
  if (refresh) c.setCredentials({ refresh_token: refresh });
  return c;
}

export function authed(): OAuth2Client {
  if (!process.env.YOUTUBE_REFRESH_TOKEN) throw new Error("Not signed in. Run: npm run auth");
  return oauthClient();
}

export const yt = () => youtube({ version: "v3", auth: authed() });
export const yta = () => youtubeAnalytics({ version: "v2", auth: authed() });

/** Writes/replaces KEY=value in .env without ever printing the value. */
export function setEnvVar(key: string, value: string, file = path.join(ROOT, ".env")): void {
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : [];
  const i = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (i >= 0) lines[i] = `${key}=${value}`; else lines.push(`${key}=${value}`);
  fs.writeFileSync(file, lines.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 });
}

/** One-time browser consent (Desktop OAuth client, loopback redirect). */
export async function runOAuthFlow(): Promise<void> {
  const c = oauthClient();
  const url = c.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES });
  log.info("Open this URL in your browser and sign in with the OrbitDesk channel's Google account:\n\n" + url + "\n");
  log.info("After you allow access, your browser goes to a 127.0.0.1 address.");
  log.info("On your own computer this finishes by itself. In Cloud Shell (or on a remote machine) that page");
  log.info("will NOT load: copy the whole address from the browser's address bar, paste it here and press Enter.\n");
  const code = await new Promise<string>((resolve, reject) => {
    let done = false;
    const finish = (c: string | null, err?: string | null) => {
      if (done) return;
      done = true;
      server.close();
      process.stdin.pause();
      c ? resolve(c) : reject(new Error(`OAuth error: ${err ?? "no code"}`));
    };
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", REDIRECT);
      if (u.pathname !== "/oauth2callback") { res.writeHead(404).end(); return; }
      const c = u.searchParams.get("code"); const err = u.searchParams.get("error");
      res.writeHead(200, { "content-type": "text/plain" }).end(c ? "Signed in. You can close this tab." : `Error: ${err}`);
      finish(c, err);
    });
    server.on("error", () => { /* port busy: pasting the address still works */ });
    server.listen(PORT, "127.0.0.1");
    // Paste fallback: accepts the full redirected address (or just the code).
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (line: string) => {
      const text = line.trim();
      if (!text) return;
      try {
        const u = new URL(text);
        finish(u.searchParams.get("code"), u.searchParams.get("error"));
      } catch {
        finish(text);
      }
    });
    setTimeout(() => finish(null, "timed out waiting for sign-in (10 min)"), 600_000).unref();
  });
  const { tokens } = await c.getToken(code);
  if (!tokens.refresh_token) throw new Error("Google returned no refresh token. Remove the app's access at myaccount.google.com/permissions and retry.");
  setEnvVar("YOUTUBE_REFRESH_TOKEN", tokens.refresh_token);
  process.env.YOUTUBE_REFRESH_TOKEN = tokens.refresh_token;
  const me = await yt().channels.list({ part: ["snippet"], mine: true });
  log.info(`Signed in. Refresh token saved to .env. Channel: ${me.data.items?.[0]?.snippet?.title ?? "(none found)"}`);
}

/** ISO 8601 duration (PT1M5S) -> seconds. */
export function isoDurationSeconds(d: string | null | undefined): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(d ?? "");
  if (!m) return 0;
  return (Number(m[1] ?? 0) * 86400) + (Number(m[2] ?? 0) * 3600) + (Number(m[3] ?? 0) * 60) + Number(m[4] ?? 0);
}
