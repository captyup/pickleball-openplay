// 驗收測試：等待名單。
// 介面照任務需求：waitingList(players) 從公開入口匯出，回傳排序後的 Player 陣列。
import { describe, expect, it } from "vitest";
import { selectNext, waitingList } from "../src/index.ts";
import type { Player } from "../src/index.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

function ids(players: readonly Player[]): string[] {
  return players.map((entry) => entry.id);
}

describe("waitingList：名單內容", () => {
  it("只包含 waiting 狀態的選手，排除 reserved、playing、away", () => {
    const players = [
      player("reserved", { status: "reserved" }),
      player("first", { gamesPlayed: 1 }),
      player("playing", { status: "playing" }),
      player("away", { status: "away" }),
      player("second", { gamesPlayed: 2 }),
    ];
    expect(ids(waitingList(players))).toEqual(["first", "second"]);
  });

  it("元素就是原本的 Player 物件", () => {
    const later = player("later", { gamesPlayed: 2 });
    const sooner = player("sooner", { gamesPlayed: 1 });
    const result = waitingList([later, sooner]);
    expect(result).toHaveLength(2);
    expect(result[0]).toBe(sooner);
    expect(result[1]).toBe(later);
  });

  it("沒有傳入任何選手時回傳空陣列", () => {
    expect(waitingList([])).toEqual([]);
  });

  it("有選手但沒有人在等待時回傳空陣列", () => {
    const players = [
      player("a", { status: "reserved" }),
      player("b", { status: "playing" }),
      player("c", { status: "away" }),
    ];
    expect(waitingList(players)).toEqual([]);
  });
});

describe("waitingList：不修改傳入的陣列", () => {
  it("排序與過濾後，傳入的陣列內容與順序不變", () => {
    const players = [
      player("a", { gamesPlayed: 3 }),
      player("b", { status: "away" }),
      player("c", { gamesPlayed: 1 }),
    ];
    const snapshot = [...players];
    expect(ids(waitingList(Object.freeze(players)))).toEqual(["c", "a"]);
    expect(players).toEqual(snapshot);
  });

  it("即使全部都在等待且順序已經正確，回傳的仍是新陣列", () => {
    const players = [player("a", { gamesPlayed: 1 }), player("b", { gamesPlayed: 2 })];
    const result = waitingList(players);
    expect(result).toEqual(players);
    expect(result).not.toBe(players);
  });
});

describe("waitingList：排序規則", () => {
  it("抽籤場次少的在前，即使等待時間比較短", () => {
    const players = [
      player("more", { gamesPlayed: 2, waitingSince: 100 }),
      player("fewer", { gamesPlayed: 1, waitingSince: 900 }),
    ];
    expect(ids(waitingList(players))).toEqual(["fewer", "more"]);
  });

  it("抽籤場次是實際場數加上起算值，不是只看實際場數", () => {
    const players = [
      player("offset", { gamesPlayed: 0, priorityOffset: 5 }),
      player("played", { gamesPlayed: 3 }),
    ];
    expect(ids(waitingList(players))).toEqual(["played", "offset"]);
  });

  it("抽籤場次相同時，waitingSince 小（等比較久）的在前", () => {
    const players = [
      player("new", { gamesPlayed: 2, waitingSince: 900 }),
      player("old", { gamesPlayed: 1, priorityOffset: 1, waitingSince: 100 }),
      player("middle", { gamesPlayed: 2, waitingSince: 500 }),
    ];
    expect(ids(waitingList(players))).toEqual(["old", "middle", "new"]);
  });

  it("抽籤場次與 waitingSince 都相同時，維持輸入陣列裡的先後順序", () => {
    const players = [
      player("c", { waitingSince: 10 }),
      player("first", { waitingSince: 5 }),
      player("a", { waitingSince: 10 }),
      player("d", { status: "playing", waitingSince: 10 }),
      player("b", { waitingSince: 10 }),
    ];
    expect(ids(waitingList(players))).toEqual(["first", "c", "a", "b"]);
  });

  it("不用亂數：同樣的輸入每次得到同樣的順序", () => {
    const players = ["e", "b", "d", "a", "c", "f"].map((id) => player(id));
    const results = Array.from({ length: 20 }, () => ids(waitingList(players)));
    expect(results).toEqual(Array.from({ length: 20 }, () => ["e", "b", "d", "a", "c", "f"]));
  });
});

describe("waitingList：與 selectNext 一致", () => {
  it("名單最前面的 4 個人就是 selectNext 抽到的人", () => {
    const players = [
      player("a", { gamesPlayed: 3, waitingSince: 1 }),
      player("b", { gamesPlayed: 1, waitingSince: 800 }),
      player("c", { gamesPlayed: 1, waitingSince: 200 }),
      player("d", { status: "playing" }),
      player("e", { priorityOffset: 2, waitingSince: 50 }),
      player("f", { gamesPlayed: 2, waitingSince: 40 }),
      player("g", { gamesPlayed: 0, waitingSince: 999 }),
    ];
    const selection = selectNext(players, () => 0);
    const front = ids(waitingList(players)).slice(0, 4);
    expect(front).toEqual(["g", "c", "b", "f"]);
    expect(selection.ok).toBe(true);
    expect(selection.ok ? [...selection.playerIds].sort() : []).toEqual([...front].sort());
  });
});
