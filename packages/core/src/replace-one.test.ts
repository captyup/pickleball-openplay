import { describe, expect, it } from "vitest";
import { replaceOne } from "./index.ts";
import type { Player, Random } from "./index.ts";

function player(id: string, overrides: Partial<Omit<Player, "id">> = {}): Player {
  return { id, status: "waiting", gamesPlayed: 0, priorityOffset: 0, waitingSince: 0, ...overrides };
}

const noTies: Random = () => 0;

/** 回傳遞補者的 ID；沒有人可以遞補時為 undefined。 */
function replacementFor(players: readonly Player[], random: Random = noTies): string | undefined {
  const result = replaceOne(players, "out", random);
  return result.ok ? result.replacementId : undefined;
}

const out = player("out", { status: "reserved", waitingSince: 10 });

describe("replaceOne", () => {
  it("交換兩人的狀態，其他人原樣保留、順序不變，且不修改輸入", () => {
    const players = [
      player("a", { status: "playing" }),
      player("in", { waitingSince: 20 }),
      out,
      player("b", { status: "reserved" }),
    ];
    const snapshot = structuredClone(players);

    expect(replaceOne(players, "out", noTies)).toEqual({
      ok: true,
      replacementId: "in",
      players: [
        players[0],
        player("in", { status: "reserved", waitingSince: 20 }),
        player("out", { waitingSince: 10 }),
        players[3],
      ],
    });
    expect(players).toEqual(snapshot);
  });

  it("抽籤場次（含起算值）少的人優先，比等待時間重要", () => {
    const players = [
      out,
      player("a", { priorityOffset: 2, waitingSince: 1 }),
      player("b", { gamesPlayed: 1, waitingSince: 900 }),
    ];
    expect(replacementFor(players)).toBe("b");
  });

  it("場次相同時，等待最久的人優先", () => {
    const players = [out, player("a", { waitingSince: 200 }), player("b", { waitingSince: 100 })];
    expect(replacementFor(players)).toBe("b");
  });

  it("場次與等待時間都相同時，由亂數決定", () => {
    const values = [0.9, 0.1];
    const random: Random = () => values.shift() ?? 0;
    expect(replacementFor([out, player("a"), player("b")], random)).toBe("b");
  });

  it("沒有人可以遞補時回傳失敗；被換掉的人與非 waiting 的人都不算", () => {
    const players = [
      out,
      player("a", { status: "reserved" }),
      player("b", { status: "playing" }),
      player("c", { status: "away" }),
    ];
    expect(replaceOne(players, "out", noTies)).toEqual({ ok: false });
  });

  it("ID 不存在時丟出含該 ID 的錯誤", () => {
    expect(() => replaceOne([out], "ghost", noTies)).toThrow("ghost");
  });

  it.each(["waiting", "playing", "away"] as const)("被換掉的人是 %s 時丟出錯誤", (status) => {
    expect(() => replaceOne([player("out", { status })], "out", noTies)).toThrow("out");
  });
});
