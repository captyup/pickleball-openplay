import { describe, expect, it } from "vitest";
import { redrawGroup } from "./index.ts";
import type { Player, Random } from "./index.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

const noTies: Random = () => 0;

const oldIds = ["o1", "o2", "o3", "o4"];
const oldGroup = oldIds.map((id) => player(id, { status: "reserved", waitingSince: 5 }));

describe("redrawGroup", () => {
  it("換成新的一組，其他人原樣保留、順序不變，且不修改輸入", () => {
    const players = [
      ...oldGroup,
      player("late", { waitingSince: 50 }),
      player("a", { waitingSince: 10 }),
      player("b", { waitingSince: 20 }),
      player("c", { waitingSince: 30 }),
      player("d", { waitingSince: 40 }),
      player("busy", { status: "playing" }),
    ];
    const snapshot = structuredClone(players);

    expect(redrawGroup(players, oldIds, noTies)).toEqual({
      ok: true,
      playerIds: ["a", "b", "c", "d"],
      players: [
        ...oldIds.map((id) => player(id, { waitingSince: 5 })),
        players[4],
        player("a", { status: "reserved", waitingSince: 10 }),
        player("b", { status: "reserved", waitingSince: 20 }),
        player("c", { status: "reserved", waitingSince: 30 }),
        player("d", { status: "reserved", waitingSince: 40 }),
        players[9],
      ],
    });
    expect(players).toEqual(snapshot);
  });

  it("其他等待中的人不足時回傳還差幾人，且不改變任何人", () => {
    const players = [...oldGroup, player("a"), player("b", { status: "away" })];
    const snapshot = structuredClone(players);

    expect(redrawGroup(players, oldIds, noTies)).toEqual({ ok: false, shortBy: 3 });
    expect(players).toEqual(snapshot);
  });

  it("ID 不存在時丟出含該 ID 的錯誤", () => {
    expect(() => redrawGroup(oldGroup, ["o1", "ghost"], noTies)).toThrow("ghost");
  });

  it.each(["waiting", "playing", "away"] as const)("原本那一組有人是 %s 時丟出錯誤", (status) => {
    const players = [...oldGroup, player("bad", { status })];
    expect(() => redrawGroup(players, ["o1", "bad"], noTies)).toThrow("bad");
  });
});
