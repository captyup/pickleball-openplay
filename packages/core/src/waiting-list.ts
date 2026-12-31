import { priorityGames } from "./priority.ts";
import type { Player } from "./priority.ts";

/**
 * 看板上的等待名單：只含 waiting 的選手，最優先被抽到的人在最前面。
 * 先比抽籤場次，再比 waitingSince；仍相同時維持輸入順序（sort 是穩定排序），
 * 不用亂數，順序才不會在每次重新整理時跳動。
 */
export function waitingList(players: readonly Player[]): Player[] {
  return players
    .filter((player) => player.status === "waiting")
    .sort((a, b) => priorityGames(a) - priorityGames(b) || a.waitingSince - b.waitingSince);
}
