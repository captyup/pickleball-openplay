import { describe, expect, it } from "vitest";
import { applyTransition } from "./index.ts";
import type { Player, PlayerStatus, Transition } from "./index.ts";

function player(id: string, status: PlayerStatus): Player {
  return { id, status, gamesPlayed: 2, priorityOffset: 1, waitingSince: 100 };
}

type SimpleType = Exclude<Transition["type"], "finish">;

const cases: readonly (readonly [SimpleType, PlayerStatus, PlayerStatus])[] = [
  ["reserve", "waiting", "reserved"],
  ["release", "reserved", "waiting"],
  ["start", "reserved", "playing"],
  ["away", "waiting", "away"],
];

describe("applyTransition", () => {
  it.each(cases)("%s 把 %s 的選手變成 %s，其他欄位不變", (type, from, to) => {
    const players = [player("a", from), player("b", from), player("c", from)];
    const result = applyTransition(players, { type, playerIds: ["c", "a"] });
    expect(result).toEqual([player("a", to), player("b", from), player("c", to)]);
    expect(result[1]).toBe(players[1]);
  });

  it("finish 讓選手回到等待、場次加 1，並更新開始等待的時間", () => {
    const players = [player("a", "playing"), player("b", "playing")];
    const result = applyTransition(players, { type: "finish", playerIds: ["a"], now: 500 });
    expect(result).toEqual([
      { ...player("a", "waiting"), gamesPlayed: 3, waitingSince: 500 },
      player("b", "playing"),
    ]);
  });

  it("不修改傳入的陣列與物件", () => {
    const players = Object.freeze([Object.freeze(player("a", "playing"))]);
    const result = applyTransition(players, { type: "finish", playerIds: ["a"], now: 500 });
    expect(result).not.toBe(players);
    expect(players).toEqual([player("a", "playing")]);
  });

  it("ID 不存在時丟出包含該 ID 的錯誤", () => {
    const players = [player("a", "waiting")];
    expect(() => applyTransition(players, { type: "reserve", playerIds: ["a", "zz"] })).toThrow(
      "找不到選手 zz",
    );
    expect(players).toEqual([player("a", "waiting")]);
  });

  const wrongStatus: readonly (readonly [Transition["type"], PlayerStatus, PlayerStatus])[] = [
    ["reserve", "reserved", "waiting"],
    ["release", "waiting", "reserved"],
    ["start", "waiting", "reserved"],
    ["finish", "reserved", "playing"],
    ["away", "playing", "waiting"],
  ];

  it.each(wrongStatus)("%s 遇到 %s 的選手時丟出錯誤", (type, actual, required) => {
    const players = [player("ok", required), player("bad", actual)];
    expect(() => applyTransition(players, { type, playerIds: ["ok", "bad"], now: 500 })).toThrow(
      `選手 bad 目前是 ${actual}，必須是 ${required}`,
    );
    expect(players).toEqual([player("ok", required), player("bad", actual)]);
  });
});
