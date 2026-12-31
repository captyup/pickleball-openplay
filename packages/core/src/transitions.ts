import type { Player, PlayerStatus } from "./priority.ts";

/** 主辦人在看板上的一次操作。 */
export type Transition =
  | {
      readonly type: "reserve" | "release" | "start" | "away";
      readonly playerIds: readonly string[];
    }
  | {
      readonly type: "finish";
      readonly playerIds: readonly string[];
      /** 這一場結束的時間（毫秒）。 */
      readonly now: number;
    };

/** 每種操作要求對象目前所在的狀態。 */
const REQUIRED_STATUS: Readonly<Record<Transition["type"], PlayerStatus>> = {
  reserve: "waiting",
  release: "reserved",
  start: "reserved",
  finish: "playing",
  away: "waiting",
};

function assertAllowed(players: readonly Player[], transition: Transition): void {
  const required = REQUIRED_STATUS[transition.type];
  for (const id of transition.playerIds) {
    const player = players.find((candidate) => candidate.id === id);
    if (player === undefined) {
      throw new Error(`找不到選手 ${id}`);
    }
    if (player.status !== required) {
      throw new Error(`選手 ${id} 目前是 ${player.status}，必須是 ${required}`);
    }
  }
}

function transitionPlayer(player: Player, transition: Transition): Player {
  switch (transition.type) {
    case "reserve":
      return { ...player, status: "reserved" };
    case "release":
      return { ...player, status: "waiting" };
    case "start":
      return { ...player, status: "playing" };
    case "finish":
      return {
        ...player,
        status: "waiting",
        gamesPlayed: player.gamesPlayed + 1,
        waitingSince: transition.now,
      };
    case "away":
      return { ...player, status: "away" };
  }
}

/** 套用一次操作，回傳新的陣列；任何一位對象不符合條件就丟出錯誤。 */
export function applyTransition(players: readonly Player[], transition: Transition): Player[] {
  assertAllowed(players, transition);
  const targets = new Set(transition.playerIds);
  return players.map((player) =>
    targets.has(player.id) ? transitionPlayer(player, transition) : player,
  );
}
