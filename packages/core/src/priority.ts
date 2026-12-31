/**
 * waiting：等待中，可以被抽。
 * reserved：已被某個場地抽出、還沒按 Play。
 * playing：正在打。
 * away：休息或離開，不會被抽，也不算「在場」。
 */
export type PlayerStatus = "waiting" | "reserved" | "playing" | "away";

export interface Player {
  readonly id: string;
  readonly status: PlayerStatus;
  /** 實際打過的場數。看板顯示這個數字。 */
  readonly gamesPlayed: number;
  /** 起算值：中途加入或休息回來時補上的場次，只影響抽籤優先權。 */
  readonly priorityOffset: number;
  /** 開始等待的時間（毫秒）：加入、回來、或上一場結束的時間。 */
  readonly waitingSince: number;
}

/** 抽籤用的場次：實際場數加上起算值。越少越優先。 */
export function priorityGames(player: Player): number {
  return player.gamesPlayed + player.priorityOffset;
}

/** 在場的人（不含休息或離開）當中最少的抽籤場次；沒有人在場時為 0。 */
export function lowestPriorityGames(players: readonly Player[]): number {
  const present = players.filter((player) => player.status !== "away");
  return present.length === 0 ? 0 : Math.min(...present.map(priorityGames));
}

/** 中途加入：優先權從在場者目前最少的場次算起，避免因為 0 場而連續被抽中。 */
export function joinMidway(id: string, players: readonly Player[], now: number): Player {
  return {
    id,
    status: "waiting",
    gamesPlayed: 0,
    priorityOffset: lowestPriorityGames(players),
    waitingSince: now,
  };
}

/**
 * 休息或離開後回來：抽籤場次取「自己原本的」與「在場者目前最少的」較大者。
 * 傳入的 player 必須是 away 狀態，所以計算在場者最少場次時不會算到他自己。
 */
export function returnFromAway(player: Player, players: readonly Player[], now: number): Player {
  const target = Math.max(priorityGames(player), lowestPriorityGames(players));
  return {
    ...player,
    status: "waiting",
    priorityOffset: target - player.gamesPlayed,
    waitingSince: now,
  };
}
