import type { Player } from "@openplay/core";
import { describe, expect, it } from "vitest";
import { addPlayer } from "./roster.ts";

const ming: Player = {
  id: "小明",
  status: "waiting",
  gamesPlayed: 0,
  priorityOffset: 0,
  waitingSince: 1000,
};

describe("addPlayer", () => {
  it("去掉前後空白，以名字當 id、當下時間當開始等待時間", () => {
    expect(addPlayer([], "  小明  ", 1000)).toEqual({ type: "added", players: [ming] });
  });

  it("新選手接在原名單後面", () => {
    expect(addPlayer([ming], "小華", 2000)).toEqual({
      type: "added",
      players: [ming, { ...ming, id: "小華", waitingSince: 2000 }],
    });
  });

  it("空字串或只有空白時不加入", () => {
    expect(addPlayer([ming], "", 2000)).toEqual({ type: "empty" });
    expect(addPlayer([ming], "   ", 2000)).toEqual({ type: "empty" });
  });

  it("去掉空白後與名單裡的名字相同時視為重複", () => {
    expect(addPlayer([ming], " 小明 ", 2000)).toEqual({ type: "duplicate" });
  });
});
