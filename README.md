# OrbitDesk Shorts pipeline

Automated, **review-gated** YouTube Shorts pipeline for the OrbitDesk channel (space & astronomy).
Free by default: Gemini free tier (or ChatGPT/Claude by copy-paste) for scripts, Kokoro for voice,
Whisper for captions, Remotion for rendering, NASA's public image library for visuals.

```
research -> plan -> script -> voice -> transcribe -> render -> REVIEW (you) -> publish -> weekly feedback
```

**Rules built into the code**
- Nothing is uploaded unless you approved it in the review page (`publishBlockReason` gate, tested).
- Only official APIs: YouTube Data API v3, YouTube Analytics API v2, Gemini/Claude APIs, NASA Images API. No scraping.
- Secrets live only in `.env` (git-ignored). Logs pass through a redactor.
- Every run estimates its cost first and stops **before any paid call** if it would exceed `MONTHLY_BUDGET_USD`.
  With the default `0`, only free tools can run.

## 1. Setup (once, on your computer)

Needs: Node.js 22.13+, Python 3.10+, ffmpeg is not required (Remotion brings its own).

```bash
git clone -b claude/shorts-pipeline https://github.com/gabogabovic9-source/orbitdesk.git
```

```bash
cd orbitdesk && npm install
```

```bash
python -m venv .venv
```

Windows: `.venv\Scripts\pip install -r py/requirements.txt` · macOS/Linux:

```bash
.venv/bin/pip install -r py/requirements.txt
```

```bash
cp .env.example .env
```

### Google Cloud (YouTube access)
1. Go to console.cloud.google.com → create a project (e.g. "orbitdesk-shorts").
2. **APIs & Services → Library**: enable **YouTube Data API v3** and **YouTube Analytics API**.
3. **OAuth consent screen**: External, add your OrbitDesk Google account as a **test user**.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**. Put the client ID and secret in `.env`.
5. Sign in once (opens a Google page; choose the OrbitDesk channel's account):

```bash
npm run auth
```

The refresh token is written to `.env` by the tool. Never paste it into chat or code.

**Audit note:** until your Google Cloud project passes YouTube's API compliance audit, YouTube locks
videos uploaded through the API to **private**. Scheduling still uploads them, but they won't go public on
their own. Either publish them by hand in YouTube Studio or request the audit (Google's "YouTube API Services -
Audit and Quota Extension" form). Check the status of the "audit" you started in that form's emails.

### Script writer (pick one in `config/pipeline.json` → `llm.provider`)
| provider | cost | setup |
|---|---|---|
| `gemini` (default) | free tier | key from aistudio.google.com/apikey → `GEMINI_API_KEY` in `.env`. Free-tier prompts may be used by Google to improve its products. |
| `manual` | free | uses your ChatGPT/Claude subscription: the tool writes prompts to `data/prompts/batch-N/*.prompt.md`; paste each into ChatGPT or Claude and save the JSON reply as `<id>.json` next to it, then rerun `npm run script`. |
| `anthropic` | ~$0.04/script | `ANTHROPIC_API_KEY` in `.env` and a budget above 0. Uses Claude Opus 5.5 at low effort, with server-side refusal fallback. |

ChatGPT Plus / Claude Pro subscriptions do **not** include API access, which is why `manual` mode exists.

### Running in Google Cloud Shell
Cloud Shell works and has Git, Node and Python already installed. Differences:
- **Sign-in:** after you allow access, the browser opens a `127.0.0.1` page that does not load. Copy that whole
  address from the address bar, paste it into the terminal where `npm run auth` is waiting, and press Enter.
- **Review page:** run `npm run review`, then click **Web Preview** (the eye-in-a-box icon at the top of Cloud Shell) →
  **Change port** → `4321`.
- **Watching a video:** download it in the Cloud Shell editor (right-click the file → Download) or use the review page.
- Cloud Shell's home folder is 5 GB and persists; the machine itself restarts after inactivity, so rerun commands with `cd ~/orbitdesk` first.

## 2. Commands

| Stage | Command | Notes |
|---|---|---|
| Research | `npm run research` | Your Shorts + metrics (first 7 days), ranked; trending Science & Tech / Education Shorts (US, GB) stored as title inspiration. |
| Plan batch 1 | `npm run plan` | 15 exploration briefs: 5 formats × 3 hook types × 3 lengths, all combinations different. |
| Script | `npm run script` | Validates: hook ≤ 2 s, one idea, CTA, length bucket, < 3 min, banned phrases, near-duplicates. Retries up to 3×. |
| Voice | `npm run voice` | Kokoro TTS (free, local; ~330 MB model downloads once). Voice in `config/pipeline.json` → `tts.voice`. |
| Captions | `npm run transcribe` | Whisper word timestamps, aligned to the exact script words. Re-checks the hook really ends by 2 s. |
| Render | `npm run render` | Remotion, 1080×1920, H.264, captions burned in, NASA photos / starfield / three.js orbit (3D only when needed). |
| All of the above | `npm run pipeline` | Runs script → render and **stops at the review gate**. |
| Review | `npm run review` | Opens http://127.0.0.1:4321 : video, title, description, tags, scheduled time (suggested automatically), Approve / Needs changes / Reject. |
| Publish | `npm run publish -- --dry-run` then `npm run publish` | Uploads approved videos as private + `publishAt`, `#Shorts`, AI-content disclosure (`containsSyntheticMedia`), not made for kids. Max ~6 uploads/day (API quota); the rest go next run. |
| Weekly feedback | `npm run feedback` | Re-ranks, writes `reports/week-DATE.md`; once ≥3 Shorts are 7+ days old, picks the winner and plans the next batch. |
| Batch report | `npm run report -- --batch 1` | `reports/batch-1.md`: made / approved / rejected / posted / spend / variant log. |
| Cost check | `npm run cost` | Estimate vs budget; makes no calls. |
| Status | `npm run status` | Counts per stage. |
| Preview the design | `npm run studio` | Remotion Studio for tweaking the video look. |
| Tests | `npm test` | Scoring, script rules, scheduling/time zones/quota, publish gate, review gate, budget, alignment, redaction. |

### Typical first two weeks
```bash
npm run research && npm run plan && npm run pipeline
```
```bash
npm run review
```
```bash
npm run publish
```
Then once a week (e.g. Monday):
```bash
npm run feedback && npm run pipeline
```

## 3. How the learning works
- **Score** = weighted z-scores against your own channel: retention (avg % viewed) 35 %, views 25 %, watch time 15 %,
  like rate 15 %, subscriber rate 10 % (`config/scoring.json`). Videos younger than 7 days are not ranked.
- **Batch 2** = 50 Shorts: 40 copy the winner's format/hook/length/style and change **exactly one** thing each
  (topic 40 %, hook wording, hook type, length, CTA, visual style, pacing); 10 keep exploring other formats.
  Each change is logged in the `variants` table and the batch report.
- Topic variants are the majority on purpose: 50 near-identical videos risk YouTube's "inauthentic / repetitive content" policy.
  A similarity check blocks scripts that are too close to existing ones.

## 4. Schedule
Default: 2 Shorts per day at **15:00 and 21:00 Europe/Bratislava** (= 14:00/20:00 UK, 9:00/15:00 US East), which
catches the UK afternoon and evening and the US morning and afternoon. Change in `config/pipeline.json` → `schedule`. After a few weeks,
compare performance by slot and adjust.

## 5. Costs (default stack)
| Stage | Tool | Cost |
|---|---|---|
| Research, upload, analytics | YouTube APIs | $0 (quota: 10,000 units/day; upload ≈ 1,600) |
| Script | Gemini free tier / manual | $0 |
| Voice | Kokoro (local) | $0 |
| Captions | faster-whisper (local) | $0 |
| Visuals | NASA Image Library / generated starfield / three.js | $0 |
| Render | Remotion (local) | $0 (Remotion is free for individuals and companies of up to 3 people) |

Prices used by the budget guard are in `config/pricing.json`.

## 6. Files
```
config/        pipeline.json (channel, schedule, providers), formats.json, scoring.json, pricing.json
voice/style.md your voice & style guide (included in every script prompt)
src/core/      pure, tested logic: scoring, schedule, costGuard, batchPlan, scriptRules, align
src/youtube/   OAuth, research, upload        src/llm/  prompt + providers
src/review/    local review page               src/report/ batch & weekly reports
remotion/      the video (React)               py/  Kokoro TTS + Whisper
data/          database, media, renders (git-ignored)    reports/  generated reports
```

## 7. NASA images
NASA material is generally not copyrighted, but some images in the library belong to third parties. The pipeline
credits the NASA IDs in each description and never uses the NASA logo. Check the credit line in the review page
before approving, and see NASA's media usage guidelines.
