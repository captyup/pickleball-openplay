import { COURT_SIZE } from "./selection.ts";
import type { Random } from "./selection.ts";

/** 一隊的兩位搭檔。 */
export type Team = readonly [string, string];

/** 同一場地上對打的兩隊。 */
export type Teams = readonly [Team, Team];

type Four = readonly [string, string, string, string];

function isFourDistinct(playerIds: readonly string[]): playerIds is Four {
  return playerIds.length === COURT_SIZE && new Set(playerIds).size === COURT_SIZE;
}

/** 把 4 個人隨機分成兩隊，3 種搭檔組合由亂數決定。 */
export function splitTeams(playerIds: readonly string[], random: Random): Teams {
  if (!isFourDistinct(playerIds)) {
    throw new Error("分隊需要剛好 4 個不重複的選手 ID");
  }
  const [a, b, c, d] = playerIds;
  // 固定第一個人，從其餘 3 人中挑搭檔，就涵蓋了全部組合。
  const choice = Math.floor(random() * 3);
  if (choice === 0) {
    return [
      [a, b],
      [c, d],
    ];
  }
  if (choice === 1) {
    return [
      [a, c],
      [b, d],
    ];
  }
  return [
    [a, d],
    [b, c],
  ];
}
