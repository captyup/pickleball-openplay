import type { Player } from "./priority.ts";
import { selectNext } from "./selection.ts";
import type { Random } from "./selection.ts";
import { applyTransition } from "./transitions.ts";

export type Redraw =
  | {
      readonly ok: true;
      readonly playerIds: readonly string[];
      readonly players: readonly Player[];
    }
  | { readonly ok: false; readonly shortBy: number };

/**
 * 按 Play 之前，把保留中的整組重抽。
 * 挑人順序與 selectNext 相同，原本那一組不會被抽回來。
 * 傳入的人必須都是 reserved，否則丟出錯誤；人數不足時不改變任何人。
 */
export function redrawGroup(
  players: readonly Player[],
  playerIds: readonly string[],
  random: Random,
): Redraw {
  // 先退回原本那一組，讓狀態檢查在「人數夠不夠」之前發生。
  const released = applyTransition(players, { type: "release", playerIds });
  // 從原本的名單挑人：原本那一組當時還是 reserved，不會被挑回來。
  const selection = selectNext(players, random);
  if (!selection.ok) {
    return selection;
  }
  return {
    ok: true,
    playerIds: selection.playerIds,
    players: applyTransition(released, { type: "reserve", playerIds: selection.playerIds }),
  };
}
