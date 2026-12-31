import { describe, expect, it } from "vitest";
import { joinMidway, lowestPriorityGames, priorityGames, returnFromAway } from "./index.ts";
import type { Player } from "./index.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

describe("priorityGames", () => {
  it("是實際場數加上起算值", () => {
    expect(priorityGames(player("a", { gamesPlayed: 3, priorityOffset: 2 }))).toBe(5);
  });
});

describe("lowestPriorityGames", () => {
  it("取在場者當中最少的抽籤場次", () => {
    const players = [
      player("a", { gamesPlayed: 3 }),
      player("b", { gamesPlayed: 1, priorityOffset: 1 }),
      player("c", { gamesPlayed: 4 }),
    ];
    expect(lowestPriorityGames(players)).toBe(2);
  });

  it("保留中與正在打的人也算在場", () => {
    const players = [
      player("a", { gamesPlayed: 5 }),
      player("b", { status: "reserved", gamesPlayed: 2 }),
      player("c", { status: "playing", gamesPlayed: 1 }),
    ];
    expect(lowestPriorityGames(players)).toBe(1);
  });

  it("休息或離開的人不算", () => {
    const players = [player("a", { gamesPlayed: 3 }), player("b", { status: "away", gamesPlayed: 1 })];
    expect(lowestPriorityGames(players)).toBe(3);
  });

  it("沒有人在場時為 0", () => {
    expect(lowestPriorityGames([])).toBe(0);
    expect(lowestPriorityGames([player("a", { status: "away", gamesPlayed: 2 })])).toBe(0);
  });
});

describe("joinMidway", () => {
  it("新選手的起算值是在場者目前最少的場次，實際場數仍是 0", () => {
    const players = [player("a", { gamesPlayed: 3 }), player("b", { gamesPlayed: 2 })];
    expect(joinMidway("new", players, 1000)).toEqual({
      id: "new",
      status: "waiting",
      gamesPlayed: 0,
      priorityOffset: 2,
      waitingSince: 1000,
    });
  });

  it("球敘裡還沒有人時起算值為 0", () => {
    expect(joinMidway("first", [], 5).priorityOffset).toBe(0);
  });
});

describe("returnFromAway", () => {
  it("自己的場次比在場者最少的還少時，補到與最少的一樣", () => {
    const resting = player("r", { status: "away", gamesPlayed: 1, waitingSince: 10 });
    const players = [resting, player("a", { gamesPlayed: 4 }), player("b", { gamesPlayed: 3 })];
    expect(returnFromAway(resting, players, 2000)).toEqual({
      id: "r",
      status: "waiting",
      gamesPlayed: 1,
      priorityOffset: 2,
      waitingSince: 2000,
    });
  });

  it("自己的場次已經比較多時，維持原本的抽籤場次", () => {
    const resting = player("r", { status: "away", gamesPlayed: 4, priorityOffset: 1 });
    const players = [resting, player("a", { gamesPlayed: 2 })];
    const back = returnFromAway(resting, players, 2000);
    expect(back.priorityOffset).toBe(1);
    expect(priorityGames(back)).toBe(5);
  });
});
