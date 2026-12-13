/** Pure scheduling logic (time zones, slots, quota). No I/O. */

const MIN = 60_000;

/** Offset (ms) of `timeZone` from UTC at instant `t`. */
export function tzOffsetMs(t: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p: Record<string, number> = {};
  for (const part of dtf.formatToParts(new Date(t))) if (part.type !== "literal") p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** Converts a wall-clock time in `timeZone` to a UTC Date (handles DST). */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  if ([y, mo, d, h, mi].some((n) => !Number.isFinite(n))) throw new Error(`Bad date/time: ${date} ${time}`);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - tzOffsetMs(guess, timeZone);
  const off2 = tzOffsetMs(t, timeZone);
  t = guess - off2;
  return new Date(t);
}

/** YYYY-MM-DD of instant `t` in `timeZone`. */
export function localDate(t: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export interface SlotOptions {
  now: Date;
  timeZone: string;
  slots: string[]; // "HH:MM" local
  maxPerDay: number;
  minLeadMinutes: number;
  taken: string[]; // ISO times already scheduled
  horizonDays?: number;
}

/** Next `count` free publish slots, respecting per-day caps and lead time. */
export function nextFreeSlots(count: number, o: SlotOptions): Date[] {
  const out: Date[] = [];
  const takenSet = new Set(o.taken.map((s) => new Date(s).toISOString()));
  const perDay = new Map<string, number>();
  for (const s of o.taken) {
    const day = localDate(new Date(s), o.timeZone);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const earliest = o.now.getTime() + o.minLeadMinutes * MIN;
  let day = localDate(o.now, o.timeZone);
  const sortedSlots = [...o.slots].sort();
  for (let i = 0; i < (o.horizonDays ?? 365) && out.length < count; i++, day = addDays(day, 1)) {
    for (const slot of sortedSlots) {
      if (out.length >= count) break;
      if ((perDay.get(day) ?? 0) >= o.maxPerDay) break;
      const at = zonedTimeToUtc(day, slot, o.timeZone);
      if (at.getTime() < earliest || takenSet.has(at.toISOString())) continue;
      out.push(at);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
  }
  return out;
}

/** YouTube quota resets at midnight Pacific time. */
export function quotaDay(t: Date): string {
  return localDate(t, "America/Los_Angeles");
}

export function uploadsAllowedToday(o: {
  dailyQuotaUnits: number; uploadQuotaCost: number; reserveQuotaUnits: number; uploadsDoneToday: number;
}): number {
  const usable = Math.max(0, o.dailyQuotaUnits - o.reserveQuotaUnits);
  return Math.max(0, Math.floor(usable / o.uploadQuotaCost) - o.uploadsDoneToday);
}

export interface PublishCandidate {
  id: string;
  status: string;
  approvedAt: string | null;
  scheduledAt: string | null;
  youtubeId: string | null;
}

/** The single gate every upload passes through. Returns a reason when blocked. */
export function publishBlockReason(c: PublishCandidate, now: Date, minLeadMinutes = 15): string | null {
  if (c.status !== "approved") return `status is "${c.status}", not "approved"`;
  if (!c.approvedAt) return "no approval recorded";
  if (c.youtubeId) return "already uploaded";
  if (!c.scheduledAt) return "no scheduled time";
  const t = Date.parse(c.scheduledAt);
  if (Number.isNaN(t)) return "scheduled time is not a valid date";
  if (t < now.getTime() + minLeadMinutes * MIN) return `scheduled time must be at least ${minLeadMinutes} min in the future`;
  return null;
}
