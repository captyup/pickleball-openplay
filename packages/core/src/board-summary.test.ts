import { describe, expect, it } from "vitest";
import { boardSummary } from "./board-summary.ts";
import type { Player } from "./priority.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

describe("boardSummary", () => {
  it("沒有選手時人數全為 0、名單為空", () => {
    expect(boardSummary([])).toEqual({
      counts: { waiting: 0, reserved: 0, playing: 0, away: 0 },
      players: [],
    });
  });

  it("計算每個狀態的人數", () => {
    const players = [
      player("a"),
      player("b"),
      player("c", { status: "playing" }),
      player("d", { status: "away" }),
    ];
    expect(boardSummary(players).counts).toEqual({
      waiting: 2,
      reserved: 0,
      playing: 1,
      away: 1,
    });
  });

  it("依輸入順序列出實際場數，且不帶抽籤用欄位", () => {
    const players = [
      player("b", { status: "reserved", gamesPlayed: 3, priorityOffset: 2, waitingSince: 9 }),
      player("a", { gamesPlayed: 1 }),
    ];
    expect(boardSummary(players).players).toStrictEqual([
      { id: "b", status: "reserved", gamesPlayed: 3 },
      { id: "a", status: "waiting", gamesPlayed: 1 },
    ]);
  });

  it("不修改傳入的陣列與物件", () => {
    const players = Object.freeze([Object.freeze(player("a", { priorityOffset: 1 }))]);
    boardSummary(players);
    expect(players).toEqual([player("a", { priorityOffset: 1 })]);
  });
});
