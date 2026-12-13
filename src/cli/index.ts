import { loadPipeline, loadFormats } from "../core/config.js";
import { latestBatch, monthToDateSpend, videos } from "../core/db.js";
import { BudgetExceededError } from "../core/costGuard.js";
import { monthlyBudgetUsd } from "../core/secrets.js";
import { log } from "../core/log.js";
import {
  feedbackStage, guard, planFirstBatch, publishStage, renderStage, scriptStage, transcribeStage, voiceStage,
} from "../stages.js";

const [, , cmd, ...rest] = process.argv;
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const has = (name: string) => rest.includes(`--${name}`);
const batchArg = () => (flag("batch") ? Number(flag("batch")) : undefined);

const HELP = `OrbitDesk Shorts pipeline

  npm run auth                          one-time Google sign-in (saves refresh token to .env)
  npm run research                      sync your Shorts + trending Shorts, print ranking
  npm run plan [-- --count 15]          plan the first (exploration) batch
  npm run script [-- --batch N]         write scripts (Gemini free / Claude / manual)
  npm run voice [-- --batch N]          text-to-speech (Kokoro, free, local)
  npm run transcribe [-- --batch N]     Whisper word timestamps (local, free)
  npm run render [-- --batch N]         render MP4s with Remotion
  npm run pipeline [-- --batch N]       script -> voice -> transcribe -> render, then STOP at review
  npm run review                        open the review queue at http://127.0.0.1:4321
  npm run publish [-- --dry-run]        upload APPROVED videos as scheduled (private + publishAt)
  npm run feedback                      weekly: re-rank, report, plan next batch from the winner
  npm run report [-- --batch N]         write reports/batch-N.md
  npm run cost [-- --batch N]           cost estimate vs monthly budget (no calls made)
  npm run status                        counts per status`;

async function main() {
  switch (cmd) {
    case "auth": {
      const { runOAuthFlow } = await import("../youtube/client.js");
      await runOAuthFlow();
      break;
    }
    case "research": {
      const { research } = await import("../youtube/research.js");
      await research();
      break;
    }
    case "plan":
      planFirstBatch(flag("count") ? Number(flag("count")) : undefined);
      break;
    case "script": await scriptStage(batchArg()); break;
    case "voice": voiceStage(batchArg()); break;
    case "transcribe": transcribeStage(batchArg()); break;
    case "render": await renderStage(batchArg()); break;
    case "pipeline": {
      const b = batchArg() ?? latestBatch() ?? undefined;
      guard("all", videos({ batch: b, status: ["planned", "needs_changes"] }));
      await scriptStage(b); voiceStage(b); transcribeStage(b); await renderStage(b);
      log.info("\nStopped at the review gate. Nothing is uploaded until you approve it: npm run review");
      break;
    }
    case "review": {
      const { startReviewServer } = await import("../review/server.js");
      startReviewServer();
      break;
    }
    case "publish": await publishStage({ dryRun: has("dry-run") }); break;
    case "feedback": await feedbackStage(); break;
    case "report": {
      const { batchReport } = await import("../report/report.js");
      const b = batchArg() ?? latestBatch();
      if (!b) throw new Error("No batches yet");
      log.info(`Wrote ${batchReport(b)}`);
      break;
    }
    case "cost": {
      const b = batchArg() ?? latestBatch() ?? undefined;
      const items = videos({ batch: b, status: ["planned", "needs_changes"] });
      const cfg = loadPipeline();
      log.info(`Stack: script=${cfg.llm.provider}, voice=${cfg.tts.engine}, captions=local Whisper (${cfg.whisper.model}), render=local Remotion, visuals=${cfg.visuals.sources.join("+")}`);
      log.info(`Month-to-date spend: $${monthToDateSpend().toFixed(2)} of $${monthlyBudgetUsd().toFixed(2)}`);
      if (items.length) guard("all", items);
      else log.info("No unscripted videos to estimate. Formats available: " + loadFormats().formats.map((f) => f.id).join(", "));
      break;
    }
    case "status": {
      const counts = new Map<string, number>();
      for (const v of videos()) counts.set(`batch ${v.batch} · ${v.status}`, (counts.get(`batch ${v.batch} · ${v.status}`) ?? 0) + 1);
      for (const [k, n] of counts) log.info(`${k}: ${n}`);
      if (!counts.size) log.info("Empty. Start with: npm run plan");
      break;
    }
    default:
      log.info(HELP);
  }
}

main().catch((e) => {
  if (e instanceof BudgetExceededError) log.error(e.message);
  else log.error(e);
  process.exitCode = 1;
});
