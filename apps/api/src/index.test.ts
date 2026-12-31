import { describe, expect, it } from "vitest";
import app from "./index.ts";

describe("GET /health", () => {
  it("回傳 ok", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
