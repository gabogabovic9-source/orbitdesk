import { redact } from "./secrets.js";

const fmt = (args: unknown[]) =>
  redact(args.map((a) => (typeof a === "string" ? a : a instanceof Error ? a.stack ?? a.message : JSON.stringify(a))).join(" "));

export const log = {
  info: (...a: unknown[]) => console.log(fmt(a)),
  warn: (...a: unknown[]) => console.warn("WARN " + fmt(a)),
  error: (...a: unknown[]) => console.error("ERROR " + fmt(a)),
};
