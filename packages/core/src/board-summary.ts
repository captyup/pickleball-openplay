import type { Player, PlayerStatus } from "./priority.ts";

export interface BoardSummary {
  readonly counts: Readonly<Record<PlayerStatus, number>>;
  readonly players: readonly Pick<Player, "id" | "status" | "gamesPlayed">[];
}

/**
 * 公開看板的摘要：各狀態人數，以及每位選手實際打過的場數（順序同輸入）。
 * 只挑公開欄位，抽籤用的 priorityOffset 與 waitingSince 不外流。
 */
export function boardSummary(players: readonly Player[]): BoardSummary {
  const counts = { waiting: 0, reserved: 0, playing: 0, away: 0 };
  for (const player of players) {
    counts[player.status] += 1;
  }
  return {
    counts,
    players: players.map(({ id, status, gamesPlayed }) => ({ id, status, gamesPlayed })),
  };
}
