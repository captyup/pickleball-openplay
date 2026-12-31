import { describe, expect, it } from "vitest";
import { splitTeams } from "./index.ts";

const ids = ["a", "b", "c", "d"];
const message = "分隊需要剛好 4 個不重複的選手 ID";

describe("splitTeams", () => {
  it.each([
    [
      0,
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ],
    [
      0.34,
      [
        ["a", "c"],
        ["b", "d"],
      ],
    ],
    [
      0.67,
      [
        ["a", "d"],
        ["b", "c"],
      ],
    ],
    [
      0.999,
      [
        ["a", "d"],
        ["b", "c"],
      ],
    ],
  ])("亂數為 %s 時得到對應的搭檔組合", (value, expected) => {
    expect(splitTeams(ids, () => value)).toEqual(expected);
  });

  it.each([
    ["空的", []],
    ["只有 3 個", ["a", "b", "c"]],
    ["有 5 個", ["a", "b", "c", "d", "e"]],
    ["有 5 個但只有 4 個不同的 ID", ["a", "b", "c", "d", "d"]],
    ["ID 重複", ["a", "a", "b", "c"]],
  ])("輸入%s時丟出錯誤", (_name, input) => {
    expect(() => splitTeams(input, () => 0)).toThrow(message);
  });
});
