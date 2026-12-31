import path from "node:path";

// 編排器的狀態機。這裡不碰檔案、git 或 LLM：全部透過 Deps 傳入，所以可以用假的實作做單元測試。
// 重試次數、預算、停止條件都由這支程式計數，不交給 agent。

export interface Limits {
  attemptsPerStation: number;
  sameCheckInARow: number;
  taskBudgetUsd: number;
  taskMinutes: number;
  sessionTurns: number;
  sessionBudgetUsd: number;
  sessionMinutes: number;
}

export interface StationConfig {
  contract: string;
  checks: string[];
}

export interface PipelineConfig {
  model: string;
  limits: Limits;
  /** 各關的 agent 可以寫入的路徑。 */
  writable: string[];
  /** 只有編排器會寫入的路徑（狀態檔、失敗紀錄）。 */
  orchestratorOwned: string[];
  pipeline: string[];
  stations: Record<string, StationConfig>;
}

export interface Attempt {
  station: string;
  attempt: number;
  /** 失敗在哪一項檢查；通過時為 null。 */
  failedCheck: string | null;
  costUsd: number;
  turns: number;
  durationMs: number;
}

export interface TaskState {
  id: string;
  status: "running" | "done" | "stopped";
  stopReason: string | null;
  stationIndex: number;
  attempts: Attempt[];
  /** 停止條件只計算這個位置之後的嘗試。人介入後重新啟動時會往後移，讓重試次數重新起算。 */
  countFrom: number;
  costUsd: number;
  elapsedMs: number;
  /** 上一次失敗的訊息，交給同一關的下一次嘗試。 */
  lastFailure: string | null;
}

export interface SessionInput {
  station: string;
  attempt: number;
  checks: string[];
  prompt: string;
}

export interface SessionOutcome {
  costUsd: number;
  turns: number;
  /** 對話沒有正常結束（逾時、SDK 錯誤、超過輪數或預算）時的說明。 */
  error: string | null;
}

export interface CheckOutcome {
  failedCheck: string | null;
  detail: string;
}

export interface Deps {
  runSession(input: SessionInput): Promise<SessionOutcome>;
  runChecks(checks: string[]): Promise<CheckOutcome>;
  readContract(file: string): string;
  /** 相對於上一個 commit 有變動的檔案（含未追蹤的），路徑相對於 repo 根目錄。 */
  changedFiles(): string[];
  commit(message: string): void;
  saveState(state: TaskState): void;
  logFailure(entry: { task: string; station: string; attempt: number; check: string; detail: string }): void;
  now(): number;
}

/** 越界：agent 改到了可寫範圍以外的檔案。這代表 harness 有洞，立刻停止、不重試。 */
export const BOUNDS = "bounds";
/** 對話本身沒有正常結束。 */
export const SESSION = "session";

export function initialState(id: string): TaskState {
  return {
    id,
    status: "running",
    stopReason: null,
    stationIndex: 0,
    attempts: [],
    countFrom: 0,
    costUsd: 0,
    elapsedMs: 0,
    lastFailure: null,
  };
}

/** 路徑（相對於 repo 根目錄）是否落在任何一個允許的 glob 內。跳出根目錄的路徑一律不允許。 */
export function isWritable(file: string, globs: readonly string[]): boolean {
  const normalized = path.normalize(file);
  if (path.isAbsolute(normalized) || normalized.startsWith("..")) {
    return false;
  }
  return globs.some((glob) => path.matchesGlob(normalized, glob));
}

/** 把 gate 的輸出轉成檢查結果。通過與否只看結束碼；失敗時從輸出找出是哪一項。 */
export function parseGateOutput(exitedOk: boolean, output: string): CheckOutcome {
  if (exitedOk) {
    return { failedCheck: null, detail: "" };
  }
  const failed = /^FAIL (\S+)$/m.exec(output)?.[1] ?? "gate";
  return { failedCheck: failed, detail: output.trim() };
}

/** 開始下一次嘗試之前檢查停止條件；回傳 null 表示可以繼續。 */
export function stopReason(state: TaskState, station: string, limits: Limits): string | null {
  const failures = state.attempts.slice(state.countFrom).filter((attempt) => attempt.station === station);
  if (failures.length >= limits.attemptsPerStation) {
    return `「${station}」已失敗 ${String(failures.length)} 次`;
  }
  const recent = failures.slice(-limits.sameCheckInARow);
  const check = recent[0]?.failedCheck;
  if (recent.length === limits.sameCheckInARow && recent.every((attempt) => attempt.failedCheck === check)) {
    return `「${station}」連續 ${String(recent.length)} 次失敗在同一項檢查：${String(check)}`;
  }
  if (state.costUsd >= limits.taskBudgetUsd) {
    return `費用 ${state.costUsd.toFixed(2)} 美元，已達任務上限 ${String(limits.taskBudgetUsd)} 美元`;
  }
  if (state.elapsedMs >= limits.taskMinutes * 60_000) {
    return `已執行 ${String(Math.round(state.elapsedMs / 60_000))} 分鐘，已達任務上限 ${String(limits.taskMinutes)} 分鐘`;
  }
  return null;
}

/** 一次對話收到的全部內容：專案規則、該關合約、需求、上次的失敗訊息。 */
export function buildPrompt(parts: {
  projectRules: string;
  contract: string;
  requirement: string;
  lastFailure: string | null;
}): string {
  const sections = [
    parts.projectRules.trim(),
    parts.contract.trim(),
    `# 任務需求\n\n${parts.requirement.trim()}`,
  ];
  if (parts.lastFailure !== null) {
    sections.push(`# 上一次嘗試的失敗訊息\n\n工作目錄保留了上一次的改動。請從這個失敗繼續修正。\n\n${parts.lastFailure}`);
  }
  return sections.join("\n\n---\n\n");
}

export async function runTask(
  task: { requirement: string; projectRules: string },
  config: PipelineConfig,
  initial: TaskState,
  deps: Deps,
): Promise<TaskState> {
  let state: TaskState = { ...initial, status: "running", stopReason: null };
  const finish = (status: "done" | "stopped", reason: string | null): TaskState => {
    state = { ...state, status, stopReason: reason };
    deps.saveState(state);
    return state;
  };

  for (;;) {
    const station = config.pipeline[state.stationIndex];
    if (station === undefined) {
      return finish("done", null);
    }
    const stationConfig = config.stations[station];
    if (stationConfig === undefined) {
      throw new Error(`設定檔裡沒有「${station}」這一關`);
    }
    const reason = stopReason(state, station, config.limits);
    if (reason !== null) {
      return finish("stopped", reason);
    }

    const attempt = state.attempts.filter((entry) => entry.station === station).length + 1;
    const startedAt = deps.now();
    const session = await deps.runSession({
      station,
      attempt,
      checks: stationConfig.checks,
      prompt: buildPrompt({
        projectRules: task.projectRules,
        contract: deps.readContract(stationConfig.contract),
        requirement: task.requirement,
        lastFailure: state.lastFailure,
      }),
    });

    const allowed = [...config.writable, ...config.orchestratorOwned];
    const outside = deps.changedFiles().filter((file) => !isWritable(file, allowed));
    let outcome: CheckOutcome;
    if (outside.length > 0) {
      outcome = { failedCheck: BOUNDS, detail: `改到了可寫範圍以外的檔案：\n${outside.join("\n")}` };
    } else if (session.error !== null) {
      outcome = { failedCheck: SESSION, detail: session.error };
    } else {
      outcome = await deps.runChecks(stationConfig.checks);
    }

    const durationMs = deps.now() - startedAt;
    const record: Attempt = {
      station,
      attempt,
      failedCheck: outcome.failedCheck,
      costUsd: session.costUsd,
      turns: session.turns,
      durationMs,
    };
    state = {
      ...state,
      attempts: [...state.attempts, record],
      costUsd: state.costUsd + session.costUsd,
      elapsedMs: state.elapsedMs + durationMs,
      lastFailure: outcome.failedCheck === null ? null : `FAIL ${outcome.failedCheck}\n${outcome.detail}`,
    };

    if (outcome.failedCheck === null) {
      state = { ...state, stationIndex: state.stationIndex + 1 };
      deps.saveState(state);
      deps.commit(`[${state.id}] ${station} 通過`);
      continue;
    }

    deps.logFailure({ task: state.id, station, attempt, check: outcome.failedCheck, detail: outcome.detail });
    if (outcome.failedCheck === BOUNDS) {
      return finish("stopped", outcome.detail);
    }
    deps.saveState(state);
  }
}
