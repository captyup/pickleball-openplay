import { priorityGames } from "./priority.ts";
import type { Player } from "./priority.ts";
import type { Random } from "./selection.ts";
import { applyTransition } from "./transitions.ts";

export type Replacement =
  | {
      readonly ok: true;
      readonly replacementId: string;
      readonly players: readonly Player[];
    }
  | { readonly ok: false };

/**
 * 按 Play 之前，只換掉保留中的其中一人。
 * 遞補順序與 selectNext 相同：抽籤場次少、等待最久、亂數。
 * 被換掉的人必須是 reserved，否則丟出錯誤；沒有人可以遞補時不改變任何人。
 */
export function replaceOne(
  players: readonly Player[],
  playerId: string,
  random: Random,
): Replacement {
  // 先退回被換掉的人，讓狀態檢查在「有沒有人可以遞補」之前發生。
  const released = applyTransition(players, { type: "release", playerIds: [playerId] });
  // 從原本的名單挑人：被換掉的人當時還是 reserved，不會被挑回來。
  const [next] = players
    .filter((player) => player.status === "waiting")
    .map((player) => ({ player, tieBreak: random() }))
    .sort(
      (a, b) =>
        priorityGames(a.player) - priorityGames(b.player) ||
        a.player.waitingSince - b.player.waitingSince ||
        a.tieBreak - b.tieBreak,
    );
  if (next === undefined) {
    return { ok: false };
  }
  const replacementId = next.player.id;
  return {
    ok: true,
    replacementId,
    players: applyTransition(released, { type: "reserve", playerIds: [replacementId] }),
  };
}
