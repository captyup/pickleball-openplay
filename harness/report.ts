import type { TaskState } from "./pipeline.ts";

// 把任務狀態整理成給人或給外層程式看的文字。只組資料，不讀檔。

export interface StepResult {
  task: string;
  status: TaskState["status"];
  /** 這一次呼叫最後跑的關卡；還沒跑過任何一關時為 null。 */
  station: string | null;
  /** 接下來輪到的關卡；已經沒有下一關時為 null。 */
  next: string | null;
  attempts: number;
  costUsd: number;
  stopReason: string | null;
}

/** --step 結束時印出的那一行前綴，後面接 JSON。外層程式靠這一行決定要不要再呼叫一次。 */
export const STEP_PREFIX = "STEP_RESULT ";

export function stepResult(state: TaskState): StepResult {
  return {
    task: state.id,
    status: state.status,
    station: state.attempts.at(-1)?.station ?? null,
    next: state.pipeline[state.stationIndex] ?? null,
    attempts: state.attempts.length,
    costUsd: Math.round(state.costUsd * 100) / 100,
    stopReason: state.stopReason,
  };
}

export function stepLine(state: TaskState): string {
  return `${STEP_PREFIX}${JSON.stringify(stepResult(state))}`;
}

const STATUS_TEXT: Record<TaskState["status"], string> = {
  running: "進行中",
  "awaiting-approval": "等待核准",
  done: "完成",
  stopped: "停止",
};

function progress(state: TaskState): string {
  return state.pipeline
    .map((station, index) => {
      if (index < state.stationIndex) {
        return `✔ ${station}`;
      }
      return index === state.stationIndex && state.status !== "awaiting-approval" ? `▶ ${station}` : `· ${station}`;
    })
    .join("  ");
}

/** 每個任務一行：狀態、各關進度、嘗試次數與費用；停止的任務多一行原因。 */
export function statusReport(entries: { where: string; state: TaskState }[]): string {
  if (entries.length === 0) {
    return "沒有任何任務。";
  }
  return entries
    .flatMap(({ where, state }) => [
      `${state.id}（${where}）　${STATUS_TEXT[state.status]}　${progress(state)}　` +
        `${String(state.attempts.length)} 次嘗試、${state.costUsd.toFixed(2)} 美元`,
      ...(state.status === "stopped" ? [`    原因：${state.stopReason ?? "（沒有記錄）"}`] : []),
    ])
    .join("\n");
}
