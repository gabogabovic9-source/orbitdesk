import { describe, expect, it } from "vitest";
import { redact } from "../src/core/secrets.js";

describe("redaction", () => {
  it("masks secret-looking strings and known values", () => {
    process.env.GEMINI_API_KEY = "my-very-secret-value";
    const out = redact("key=AIzaSyA1234567890abcdefghijklmnop tok=ya29.abc.def refresh=1//0gABCDEFGHIJKLMNOPQRSTUVWX my-very-secret-value GOCSPX-abc123");
    expect(out).not.toMatch(/AIza|ya29|1\/\/0g|my-very-secret|GOCSPX/);
    delete process.env.GEMINI_API_KEY;
  });
});
