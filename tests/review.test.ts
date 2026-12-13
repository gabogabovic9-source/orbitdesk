import { beforeAll, describe, expect, it } from "vitest";

process.env.PIPELINE_DB = ":memory:";
const { createBatch, getVideo, insertVideo, updateVideo } = await import("../src/core/db.js");
const { applyReview, originAllowed } = await import("../src/review/server.js");
const { publishBlockReason } = await import("../src/core/schedule.js");

const now = new Date("2026-12-14T10:00:00Z"); // 11:00 in Bratislava

beforeAll(() => {
  const b = createBatch("explore");
  for (const id of ["a", "b", "c"]) {
    insertVideo(id, b, { format: "x", hookType: "y", lengthBucket: "short" });
    updateVideo(id, { status: "in_review", video_path: `/tmp/${id}.mp4`, title: "T #Shorts", description: "D", tags: "[]" });
  }
});

const gate = (id: string) => {
  const v = getVideo(id)!;
  return publishBlockReason({ id, status: v.status, approvedAt: v.approved_at, scheduledAt: v.scheduled_at, youtubeId: v.youtube_id }, now);
};

describe("review gate", () => {
  it("in-review videos cannot be published", () => {
    expect(gate("a")).toMatch(/not "approved"/);
  });

  it("approval needs a scheduled time at least the lead time ahead", () => {
    expect(applyReview("a", { action: "approve" }, now)).toEqual({ ok: false, error: "choose a scheduled time first" });
    const r = applyReview("a", { action: "approve", scheduledLocal: "2026-12-14T11:30" }, now);
    expect(r.ok).toBe(false);
  });

  it("approves with a valid local time, converts it to UTC, then passes the publish gate", () => {
    expect(applyReview("a", { action: "approve", scheduledLocal: "2026-12-14T21:00", title: "Why space is silent" }, now)).toEqual({ ok: true });
    const v = getVideo("a")!;
    expect(v.status).toBe("approved");
    expect(v.scheduled_at).toBe("2026-12-14T20:00:00.000Z");
    expect(v.title).toBe("Why space is silent #Shorts");
    expect(gate("a")).toBeNull();
  });

  it("refuses two videos in the same slot", () => {
    const r = applyReview("b", { action: "approve", scheduledLocal: "2026-12-14T21:00" }, now);
    expect(r).toEqual({ ok: false, error: "a is already scheduled at that time" });
  });

  it("rejected and needs-changes videos stay blocked", () => {
    expect(applyReview("b", { action: "reject" }, now)).toEqual({ ok: true });
    expect(gate("b")).toMatch(/not "approved"/);
    expect(applyReview("c", { action: "needs_changes" }, now).ok).toBe(false); // note required
    expect(applyReview("c", { action: "needs_changes", note: "shorter hook" }, now)).toEqual({ ok: true });
    expect(getVideo("c")!.review_note).toBe("shorter hook");
    expect(gate("c")).toMatch(/not "approved"/);
  });

  it("un-approving blocks publishing again", () => {
    expect(applyReview("a", { action: "unapprove" }, now)).toEqual({ ok: true });
    expect(gate("a")).toMatch(/not "approved"/);
  });

  it("validates title length", () => {
    expect(applyReview("a", { action: "save", title: "x".repeat(99) }, now).ok).toBe(false);
  });
});

describe("review page origin check", () => {
  it("allows local and Cloud Shell Web Preview, blocks other sites", () => {
    expect(originAllowed(undefined, 4321)).toBe(true);
    expect(originAllowed("http://127.0.0.1:4321", 4321)).toBe(true);
    expect(originAllowed("https://4321-cs-123456-default.cs-europe-west1-iuzs.cloudshell.dev", 4321)).toBe(true);
    expect(originAllowed("https://evil.example.com", 4321)).toBe(false);
    expect(originAllowed("https://4321-x.cloudshell.dev.evil.com", 4321)).toBe(false);
    expect(originAllowed("http://4321-x.cloudshell.dev", 4321)).toBe(false);
  });
});
