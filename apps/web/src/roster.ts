import { joinMidway } from "@openplay/core";
import type { Player } from "@openplay/core";

export type AddResult =
  | { readonly type: "added"; readonly players: readonly Player[] }
  | { readonly type: "empty" }
  | { readonly type: "duplicate" };

/** 把主辦人輸入的名字加進名單；名字去掉前後空白後就是選手的 id。 */
export function addPlayer(players: readonly Player[], input: string, now: number): AddResult {
  const name = input.trim();
  if (name === "") {
    return { type: "empty" };
  }
  if (players.some((player) => player.id === name)) {
    return { type: "duplicate" };
  }
  return { type: "added", players: [...players, joinMidway(name, players, now)] };
}
