import { describe, expect, it } from "vitest";
import { localDate, nextFreeSlots, publishBlockReason, quotaDay, uploadsAllowedToday, zonedTimeToUtc } from "../src/core/schedule.js";

const TZ = "Europe/Bratislava";

describe("time zones", () => {
  it("converts winter (CET, UTC+1) and summer (CEST, UTC+2) local times", () => {
    expect(zonedTimeToUtc("2026-01-15", "15:00", TZ).toISOString()).toBe("2026-01-15T14:00:00.000Z");
    expect(zonedTimeToUtc("2026-07-15", "15:00", TZ).toISOString()).toBe("2026-07-15T13:00:00.000Z");
  });
  it("handles the DST change days", () => {
    expect(zonedTimeToUtc("2026-03-29", "21:00", TZ).toISOString()).toBe("2026-03-29T19:00:00.000Z");
    expect(zonedTimeToUtc("2026-10-25", "21:00", TZ).toISOString()).toBe("2026-10-25T20:00:00.000Z");
  });
  it("YouTube quota day follows Pacific time", () => {
    expect(quotaDay(new Date("2026-12-14T07:00:00Z"))).toBe("2026-12-13");
    expect(quotaDay(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14");
  });
});

describe("slots", () => {
  const base = { timeZone: TZ, slots: ["21:00", "15:00"], maxPerDay: 2, minLeadMinutes: 60, taken: [] as string[] };

  it("skips slots that are too soon and fills in order", () => {
    const now = new Date("2026-12-14T13:30:00Z"); // 14:30 local -> 15:00 is < 60 min away
    const s = nextFreeSlots(3, { ...base, now }).map((d) => d.toISOString());
    expect(s).toEqual(["2026-12-14T20:00:00.000Z", "2026-12-15T14:00:00.000Z", "2026-12-15T20:00:00.000Z"]);
  });

  it("respects already-taken slots and the per-day cap", () => {
    const now = new Date("2026-12-14T06:00:00Z");
    const taken = ["2026-12-14T14:00:00.000Z"];
    const s = nextFreeSlots(2, { ...base, now, taken, maxPerDay: 1 }).map((d) => localDate(d, TZ));
    expect(s).toEqual(["2026-12-15", "2026-12-16"]);
  });

  it("never returns duplicates", () => {
    const now = new Date("2026-12-14T06:00:00Z");
    const s = nextFreeSlots(20, { ...base, now }).map((d) => d.toISOString());
    expect(new Set(s).size).toBe(20);
  });
});

describe("quota", () => {
  it("allows ~6 uploads/day on the default quota, minus a reserve", () => {
    expect(uploadsAllowedToday({ dailyQuotaUnits: 10000, uploadQuotaCost: 1600, reserveQuotaUnits: 400, uploadsDoneToday: 0 })).toBe(6);
    expect(uploadsAllowedToday({ dailyQuotaUnits: 10000, uploadQuotaCost: 1600, reserveQuotaUnits: 400, uploadsDoneToday: 6 })).toBe(0);
    expect(uploadsAllowedToday({ dailyQuotaUnits: 10000, uploadQuotaCost: 1600, reserveQuotaUnits: 400, uploadsDoneToday: 9 })).toBe(0);
  });
});

describe("publish gate (never publish without approval)", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  const ok = { id: "v1", status: "approved", approvedAt: "2026-12-14T09:00:00Z", scheduledAt: "2026-12-14T20:00:00Z", youtubeId: null };
  it("allows an approved, future-scheduled, not-yet-uploaded video", () => {
    expect(publishBlockReason(ok, now)).toBeNull();
  });
  it.each(["rendered", "in_review", "rejected", "needs_changes"])("blocks status %s", (status) => {
    expect(publishBlockReason({ ...ok, status }, now)).toMatch(/not "approved"/);
  });
  it("blocks when approval timestamp is missing", () => {
    expect(publishBlockReason({ ...ok, approvedAt: null }, now)).toMatch(/no approval/);
  });
  it("blocks double uploads", () => {
    expect(publishBlockReason({ ...ok, youtubeId: "abc" }, now)).toMatch(/already uploaded/);
  });
  it("blocks past or too-soon times", () => {
    expect(publishBlockReason({ ...ok, scheduledAt: "2026-12-14T10:05:00Z" }, now)).toMatch(/future/);
    expect(publishBlockReason({ ...ok, scheduledAt: null }, now)).toMatch(/no scheduled/);
    expect(publishBlockReason({ ...ok, scheduledAt: "garbage" }, now)).toMatch(/valid/);
  });
});
