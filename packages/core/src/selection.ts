import { priorityGames } from "./priority.ts";
import type { Player } from "./priority.ts";

/** 一個場地上場的人數。 */
export const COURT_SIZE = 4;

/** 亂數來源由外部傳入（回傳 0 以上、小於 1 的數），測試才能重現。 */
export type Random = () => number;

export type Selection =
  | { readonly ok: true; readonly playerIds: readonly string[] }
  | { readonly ok: false; readonly shortBy: number };

/** 「怎麼選下一組人」的介面。之後要加其他排法時，換掉實作即可。 */
export type Selector = (players: readonly Player[], random: Random) => Selection;

/**
 * 選出下一組上場的人，依序比較：
 * 1. 抽籤場次少的優先。
 * 2. 場次相同時，等待最久的優先。
 * 3. 仍然相同時，用亂數決定。
 * 只有 waiting 狀態的人會被抽；不足一組時回傳還差幾人。
 */
export const selectNext: Selector = (players, random) => {
  const candidates = players.filter((player) => player.status === "waiting");
  if (candidates.length < COURT_SIZE) {
    return { ok: false, shortBy: COURT_SIZE - candidates.length };
  }
  const ranked = candidates
    .map((player) => ({ player, tieBreak: random() }))
    .sort(
      (a, b) =>
        priorityGames(a.player) - priorityGames(b.player) ||
        a.player.waitingSince - b.player.waitingSince ||
        a.tieBreak - b.tieBreak,
    );
  return { ok: true, playerIds: ranked.slice(0, COURT_SIZE).map(({ player }) => player.id) };
};
