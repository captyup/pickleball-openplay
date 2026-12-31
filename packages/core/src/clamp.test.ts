import { describe, expect, it } from "vitest";
import { clamp } from "./index.ts";

describe("clamp", () => {
  it("低於下限時回傳下限", () => {
    expect(clamp(-1, 0, 10)).toBe(0);
  });

  it("高於上限時回傳上限", () => {
    expect(clamp(11, 0, 10)).toBe(10);
  });

  it("在範圍內時原樣回傳", () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it("剛好等於邊界時原樣回傳", () => {
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });
});
