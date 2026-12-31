import { describe, expect, it } from "vitest";
import { COURT_SIZE, selectNext } from "./index.ts";
import type { Player, Random } from "./index.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

/** 依序回傳指定數值的亂數來源。 */
function sequence(values: readonly number[]): Random {
  let index = 0;
  return () => {
    const value = values[index] ?? 0;
    index += 1;
    return value;
  };
}

const noTies = sequence([]);

describe("selectNext", () => {
  it("一組是 4 個人", () => {
    expect(COURT_SIZE).toBe(4);
  });

  it("場次少的人優先", () => {
    const players = [
      player("a", { gamesPlayed: 3 }),
      player("b", { gamesPlayed: 0 }),
      player("c", { gamesPlayed: 2 }),
      player("d", { gamesPlayed: 1 }),
      player("e", { gamesPlayed: 4 }),
      player("f", { gamesPlayed: 5 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["b", "d", "c", "a"] });
  });

  it("場次相同時，等待最久的人優先", () => {
    const players = [
      player("a", { gamesPlayed: 1, waitingSince: 500 }),
      player("b", { gamesPlayed: 1, waitingSince: 100 }),
      player("c", { gamesPlayed: 1, waitingSince: 400 }),
      player("d", { gamesPlayed: 1, waitingSince: 200 }),
      player("e", { gamesPlayed: 1, waitingSince: 300 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["b", "d", "e", "c"] });
  });

  it("場次比等待時間重要：場次少的人就算剛開始等也先上", () => {
    const players = [
      player("a", { gamesPlayed: 2, waitingSince: 100 }),
      player("b", { gamesPlayed: 2, waitingSince: 200 }),
      player("c", { gamesPlayed: 2, waitingSince: 300 }),
      player("d", { gamesPlayed: 2, waitingSince: 400 }),
      player("e", { gamesPlayed: 1, waitingSince: 900 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["e", "a", "b", "c"] });
  });

  it("起算值計入優先權：中途加入的人不會因為實際 0 場而插隊", () => {
    const players = [
      player("new", { gamesPlayed: 0, priorityOffset: 2, waitingSince: 50 }),
      player("a", { gamesPlayed: 1, waitingSince: 100 }),
      player("b", { gamesPlayed: 1, waitingSince: 200 }),
      player("c", { gamesPlayed: 1, waitingSince: 300 }),
      player("d", { gamesPlayed: 1, waitingSince: 400 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["a", "b", "c", "d"] });
  });

  it("場次與等待時間都相同時，由亂數決定順序", () => {
    const players = [player("a"), player("b"), player("c"), player("d"), player("e")];
    const random = sequence([0.5, 0.1, 0.9, 0.3, 0.2]);
    expect(selectNext(players, random)).toEqual({ ok: true, playerIds: ["b", "e", "d", "a"] });
  });

  it("等待時間比亂數重要", () => {
    const players = [
      player("a", { waitingSince: 100 }),
      player("b", { waitingSince: 200 }),
      player("c", { waitingSince: 300 }),
      player("d", { waitingSince: 400 }),
      player("e", { waitingSince: 500 }),
    ];
    const random = sequence([0.9, 0.8, 0.7, 0.6, 0.1]);
    expect(selectNext(players, random)).toEqual({ ok: true, playerIds: ["a", "b", "c", "d"] });
  });

  it("保留中、正在打、休息的人不會被抽到", () => {
    const players = [
      player("reserved", { status: "reserved" }),
      player("playing", { status: "playing" }),
      player("away", { status: "away" }),
      player("a", { gamesPlayed: 5, waitingSince: 100 }),
      player("b", { gamesPlayed: 5, waitingSince: 200 }),
      player("c", { gamesPlayed: 5, waitingSince: 300 }),
      player("d", { gamesPlayed: 5, waitingSince: 400 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["a", "b", "c", "d"] });
  });

  it("等待中剛好 4 人時可以抽", () => {
    const players = [
      player("a", { waitingSince: 1 }),
      player("b", { waitingSince: 2 }),
      player("c", { waitingSince: 3 }),
      player("d", { waitingSince: 4 }),
    ];
    expect(selectNext(players, noTies)).toEqual({ ok: true, playerIds: ["a", "b", "c", "d"] });
  });

  it("等待中不足 4 人時不能抽，並回報還差幾人", () => {
    const players = [player("a"), player("b"), player("c"), player("playing", { status: "playing" })];
    expect(selectNext(players, noTies)).toEqual({ ok: false, shortBy: 1 });
    expect(selectNext([], noTies)).toEqual({ ok: false, shortBy: 4 });
  });
});
