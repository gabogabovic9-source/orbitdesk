# YouTube Shorts Pipeline — Plan (draft v0, nothing built or connected yet)

Status: **awaiting your answers** (see "Questions" at the end). No accounts connected, no paid API called, no money spent.

---

## 1. Architecture at a glance

```
            ┌─────────────┐   ┌─────────────┐   ┌──────────────┐   ┌──────────────┐
 research ─▶│ rank/score  │──▶│ plan batch  │──▶│ script (LLM) │──▶│ voice (TTS / │
 (YT APIs)  │  (learned   │   │ (15 → 50    │   │ + style.md   │   │  your audio) │
            │   priors)   │   │  variants)  │   └──────────────┘   └──────┬───────┘
            └─────▲───────┘   └─────────────┘                             ▼
                  │                                          ┌────────────────────────┐
                  │                                          │ Whisper word timestamps│
                  │                                          └──────────┬─────────────┘
                  │                                                     ▼
          weekly feedback                                   ┌────────────────────────┐
           (cron/manual)                                    │ Remotion render 9:16   │
                  │                                         │ + captions (+three.js) │
                  │                                         └──────────┬─────────────┘
                  │                                                    ▼
            ┌─────┴───────┐   ┌────────────────────┐        ┌────────────────────────┐
            │ batch report│◀──│ upload + schedule  │◀──────│ REVIEW QUEUE (local web)│
            └─────────────┘   │ (only if approved) │ approve│ video/title/desc/tags/ │
                              └────────────────────┘        │ scheduled time         │
                                                            └────────────────────────┘
```

**Single source of truth:** a local SQLite database (`data/pipeline.db`) with tables
`videos`, `metrics_snapshots`, `batches`, `variants` (what each one tests), `scripts`,
`renders`, `reviews`, `uploads`, `cost_ledger`. Every stage reads from and writes to it,
so every stage can be re-run independently and idempotently.

**Language split:**
- **TypeScript/Node** — Remotion compositions, the review-queue web app, the CLI.
- **Python** (optional, only if local Whisper is chosen) — `faster-whisper` for word-level timestamps.
  If you prefer one language, I can use the OpenAI Whisper API from Node instead.

## 2. Stages and commands (target CLI)

| # | Stage | Command | What it does |
|---|-------|---------|--------------|
| 0 | Auth | `npm run auth` | One-time OAuth consent in your browser; refresh token saved to `.env`/token file (git-ignored). |
| 1 | Research | `npm run research` | Lists your Shorts via Data API v3, pulls per-video metrics from Analytics API, stores snapshots, prints a ranked table. |
| 2 | Plan batch | `npm run plan -- --batch 1 --count 15` | Creates 15 briefs that deliberately spread across formats/hooks/lengths (an exploration batch). |
| 3 | Script | `npm run script -- --batch 1` | LLM writes scripts from `/voice/style.md` + brief. Validator enforces hook ≤ 2 s, one idea, CTA. |
| 4 | Voice | `npm run voice -- --batch 1` | TTS (or imports your recorded audio files). |
| 5 | Transcribe | `npm run transcribe -- --batch 1` | Whisper word-level timestamps → `captions.json` per video. |
| 6 | Render | `npm run render -- --batch 1` | Remotion → 1080×1920 MP4, < 3 min, burned-in captions. |
| 7 | Review | `npm run review` | Opens `http://localhost:4321`: video player, editable title/description/tags/time, Approve / Reject / Needs changes. |
| 8 | Publish | `npm run publish` | Uploads **only approved** items: `private` + `publishAt` (scheduled), AI disclosure flag, `#Shorts`. |
| 9 | Feedback | `npm run feedback` | Re-ranks, picks the winner after 7 days, generates the variant plan (e.g. 50), writes the weekly report. |
| — | Costs | `npm run cost -- --stage all --dry-run` | Shows estimated cost of a run vs. remaining monthly budget. |
| — | Report | `npm run report -- --batch 1` | Markdown report: made / approved / posted / spend. |

`npm run pipeline -- --batch N` will chain stages 2–7 and **stop at the review gate**. Nothing
after stage 7 runs without explicit approval rows in the database.

## 3. Scoring (what "best performer" means)

Raw views are misleading for Shorts (age, upload time, swipe-away dynamics). Proposed score,
computed on a **fixed window** (e.g. first 7 days after publish) so old and new videos compare fairly:

```
score = w1·z(log views_7d)
      + w2·z(averageViewPercentage)      # retention proxy
      + w3·z(estimatedMinutesWatched_7d)
      + w4·z(likes / views)
      + w5·z(subscribersGained / views)
```

- `z()` = standardised against your own channel's history (not global benchmarks).
- Default weights favour retention, configurable in `config/scoring.json`.
- Videos younger than the window are marked **"immature"** and excluded from the winner choice.
- Tested with fixed fixtures (ties, missing metrics, zero views, immature videos).

**Honest caveat:** 15 videos after 7 days is a weak signal: one result can be luck. The plan treats
the "winner" as a hypothesis. Each of the 50 variants changes **one variable at a time** (hook wording,
length bucket, opening visual, CTA, pacing, topic within the format) and the log records exactly which
variable and value were tested, so the weekly re-rank can tell which change helped.

## 4. Script rules (enforced in code, unit-tested)

- Hook: first sentence must be speakable in ≤ 2 s (word count × your measured words-per-second,
  then verified after TTS/Whisper using the real timestamps; fails → regenerated).
- One idea: brief carries a single `idea` field; an LLM-judge check plus a length cap rejects multi-topic scripts.
- CTA: required final segment, chosen from a CTA list in your style guide.
- Total length < 3 min (hard), with a target length bucket from the batch plan.
- Style: `/voice/style.md` is injected into every prompt; banned words/phrases from it are checked deterministically.

## 5. Render (Remotion + React)

- Composition `Short` at 1080×1920, 30 fps; duration derived from the audio.
- Captions from Whisper word timings: word-by-word highlight, max ~3–4 words on screen, kept out of the
  bottom ~20 % and right edge, where YouTube's UI sits.
- Visual layer options (your answer decides): kinetic typography only / your own B-roll / stock footage
  through an official API (e.g. Pexels) / AI-generated images. `three.js` (via `@remotion/three`) only
  when a brief explicitly requests a 3D element.
- **Licence note:** Remotion is free for individuals and companies of up to 3 people; larger
  companies need a paid company licence.

## 6. Publishing rules (official API only)

- `videos.insert` with OAuth (scope `youtube.upload`; `youtube.readonly` + `yt-analytics.readonly` for research).
- Scheduled = `privacyStatus: private` + `publishAt`.
- `#Shorts` in the title or description (there is no API "Shorts" flag; YouTube classifies by the vertical
  format and a duration under 3 minutes).
- AI disclosure: set the API's synthetic/altered-media status field when the video uses realistic
  AI-generated voice/visuals (I will confirm the exact current field name in the docs before building).
- `selfDeclaredMadeForKids` set explicitly.

**Two constraints you should know about now:**
1. **API audit:** uploads from an unverified Google Cloud API project are **locked to private** until the
   project passes YouTube's API compliance audit. Until then the tool can upload, but you would publish manually,
   or we apply for the audit early (it can take weeks).
2. **Quota:** the default Data API quota is 10,000 units/day and one upload costs ~1,600 units, so roughly
   **6 uploads per day**. 50 variants = ~9 days of uploads unless you request more quota. The scheduler will
   queue uploads across days automatically.

## 7. Content-policy risk (please read)

YouTube's monetisation policy on inauthentic / mass-produced, repetitive content targets channels
that publish many near-identical videos. 50 close variants in a short period could trigger it.
Mitigations built into the plan: variants must differ in substance (topic/idea), not just wording; a
spacing rule (max N per day, configurable); a similarity check between scripts that blocks near-duplicates.

## 8. Cost estimate (rough, to be finalised once you tell me your tools)

| Stage | Free option | Paid option | Rough paid cost per Short |
|-------|-------------|-------------|---------------------------|
| Research / analytics / upload | YouTube APIs (quota only) | — | $0 |
| Script | — | LLM API (Claude or another) | a few cents |
| Voice | Your own recording | TTS / voice clone (e.g. ElevenLabs) | subscription-dependent; often ~$5–$22+/month tier |
| Captions | Local Whisper (`faster-whisper`, CPU OK) | OpenAI Whisper API | ~$0.006 per audio minute |
| Visuals | Text/kinetic only, own B-roll, Pexels API | AI image/video generation | $0.02–$1+ depending on tool |
| Render | Local Remotion | Remotion Lambda | a few cents |

Order of magnitude: **65 Shorts (15 + 50) could cost roughly $0–$10** with local Whisper + your own
voice, or **$30–$100+** with AI voice and AI visuals. Exact numbers go in `config/pricing.json`.

**Budget guard:** every paid call goes through `costGuard.reserve(stage, estimate)`. Before a run,
the tool sums the estimate for the whole run + month-to-date spend from `cost_ledger`; if it would
exceed `MONTHLY_BUDGET_USD`, it **aborts before any call** and prints the breakdown. Actual costs
are recorded after each call. Tested.

## 9. Security

- All secrets in `.env` (git-ignored); `.env.example` committed with placeholder names only.
- OAuth refresh token in `.secrets/token.json` (git-ignored, file mode 600) or in `.env`, your choice.
- A log redactor masks anything that looks like a key or token; a test asserts no secret value appears in logs.
- OAuth runs **on your machine**; I will never ask you to paste tokens into chat.

## 10. Tests (Vitest; pytest if Python Whisper is used)

- `scoring.test.ts` — normalisation, weights, immature exclusion, ties, missing data.
- `script.test.ts` — hook timing, single idea, CTA present, length caps, banned phrases.
- `schedule.test.ts` — time zones/DST, quota spreading across days, "never publish unapproved",
  `publishAt` must be in the future, no double uploads.
- `costGuard.test.ts` — budget abort, ledger maths.
- YouTube/LLM/TTS clients are mocked; no test touches a real API.

## 11. Build order (no spending until step 5)

1. Repo scaffold, DB schema, config, `.env.example`, README.
2. Scoring, scheduling, script validator and cost guard + tests (pure logic, $0).
3. Remotion composition with captions, rendered from a sample audio file ($0).
4. Review-queue web page ($0).
5. **Checkpoint with you:** connect OAuth (read-only first) → research run on your real channel.
6. Script/voice generation for batch 1 (first spending, within budget).
7. Review → approve → schedule. Report.
8. Day 7+: feedback → variant plan → batch 2.

## 12. Deliverables

- `README.md` — setup (Google Cloud project, enabling APIs, OAuth client, `.env`), exact commands per stage.
- `.env.example`.
- `reports/batch-N.md` — made / approved / rejected / posted (with video IDs and scheduled times) / spend.
- `reports/variants-log.md` (+ DB table) — per variant: parent, variable tested, value, result.

---

## Questions (please answer before I build)

1. Channel name, and is it a personal channel or a Brand Account?
2. Niche and target audience (and language of the videos: English, Slovak, both?).
3. Voice/style notes, or will you put them in `/voice/style.md` now? Include 2–3 example scripts or links to your best Shorts if possible.
4. Monthly budget in USD/EUR.
5. Which tools do you already have? (LLM API key: Claude / OpenAI / other; TTS or voice clone; Whisper local vs API; stock footage or AI image/video tools; Remotion licence status.)
6. Narration: your own recorded voice, a clone of your voice, or a generic TTS voice? (This affects cost and the AI-disclosure requirement.)
7. Visual style: text-only/kinetic, your B-roll, stock footage, or AI-generated visuals?
8. Where will this run? This cloud session is temporary, so the pipeline must live in a Git repo and run on your
   computer (needed for the OAuth browser login and the local review page). Shall I create a GitHub repo, and with what name?
9. Has your Google Cloud project passed the YouTube API audit? If not, are you OK with publishing manually at first, or applying for the audit?
10. Your time zone and preferred posting slots (e.g. 1–2 per day at fixed times)?
11. Do you really want 50 variants of one winner, or would ~20 variants plus new exploration be acceptable given the policy risk in §7?
