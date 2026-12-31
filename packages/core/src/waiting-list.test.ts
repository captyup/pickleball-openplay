import { describe, expect, it } from "vitest";
import type { Player } from "./priority.ts";
import { waitingList } from "./waiting-list.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

function ids(players: readonly Player[]): string[] {
  return players.map((entry) => entry.id);
}

describe("waitingList", () => {
  it("只列出等待中的選手", () => {
    const players = [
      player("a", { status: "away" }),
      player("b"),
      player("c", { status: "reserved" }),
      player("d", { status: "playing" }),
    ];
    expect(ids(waitingList(players))).toEqual(["b"]);
  });

  it("先比抽籤場次，再比等待時間，最後維持輸入順序", () => {
    const players = [
      player("offset", { priorityOffset: 2 }),
      player("late", { gamesPlayed: 1, waitingSince: 9 }),
      player("tie1", { gamesPlayed: 1, waitingSince: 3 }),
      player("tie2", { gamesPlayed: 1, waitingSince: 3 }),
    ];
    expect(ids(waitingList(players))).toEqual(["tie1", "tie2", "late", "offset"]);
  });

  it("不修改傳入的陣列", () => {
    const players = Object.freeze([player("b", { gamesPlayed: 1 }), player("a")]);
    expect(ids(waitingList(players))).toEqual(["a", "b"]);
    expect(ids(players)).toEqual(["b", "a"]);
  });
});
