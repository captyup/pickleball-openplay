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
  /** 這一關的 agent 可以寫入的路徑。 */
  writable: string[];
  /** 從 writable 裡排除的路徑。 */
  except: string[];
  /** 這一關的工作純粹是「讓檢查通過」：檢查已經通過就不開對話。 */
  skipIfPassing: boolean;
  /** 這一關通過後停下來等人核准，核准後才進下一關。 */
  requiresApproval: boolean;
  /** false：這一關不開對話，只由編排器跑檢查；沒通過就停止，交給人處理。 */
  conversation: boolean;
  /** 這一關通過後，把實際操作的證據（截圖）收進任務目錄。 */
  evidence: boolean;
  /** 這一關一定要留下改動。對話結束後什麼都沒改就算失敗，免得「什麼都沒做」也通過檢查。 */
  mustChange: boolean;
}

export interface PipelineConfig {
  model: string;
  limits: Limits;
  /** 只有編排器會寫入的路徑（狀態檔、失敗紀錄）。 */
  orchestratorOwned: string[];
  /** 驗收測試所在的路徑。人核准後，這些檔案不能再被新增、修改或刪除。 */
  acceptance: string[];
  /** 可以用 issue 開任務的 GitHub 帳號。issue 內文會交給 agent，所以不接受其他人開的 issue。 */
  issueAuthors: string[];
  /** 任務級別對應要跑的關卡。 */
  levels: Record<string, string[]>;
  stations: Record<string, StationConfig>;
}

export interface Attempt {
  station: string;
  attempt: number;
  /** 失敗在哪一項檢查；通過時為 null。 */
  failedCheck: string | null;
  /** 檢查原本就通過，沒有開對話。 */
  skipped: boolean;
  costUsd: number;
  turns: number;
  durationMs: number;
  /** agent 在對話中呼叫 run_gate 的次數。 */
  gateCalls: number;
  /** agent 在對話中被拒絕的寫入次數。 */
  deniedWrites: number;
}

export interface TaskState {
  id: string;
  status: "running" | "awaiting-approval" | "done" | "stopped";
  stopReason: string | null;
  /** 這個任務要跑的關卡，建立任務時依級別決定，之後不變。 */
  pipeline: string[];
  stationIndex: number;
  attempts: Attempt[];
  /** 停止條件只計算這個位置之後的嘗試。人介入後重新啟動時會往後移，讓重試次數重新起算。 */
  countFrom: number;
  costUsd: number;
  elapsedMs: number;
  /** 目前的失敗訊息，交給同一關的下一次對話。 */
  lastFailure: string | null;
  /** 人核准當下驗收測試每個檔案的雜湊值；之後每一關結束都要核對。還沒核准過時為 null。 */
  approvedHashes: Record<string, string> | null;
  /** QA 關留下的證據檔案（相對於 repo 根目錄）。 */
  evidence: string[];
}

export interface SessionInput {
  station: string;
  attempt: number;
  checks: string[];
  writable: string[];
  except: string[];
  prompt: string;
}

export interface SessionOutcome {
  costUsd: number;
  turns: number;
  gateCalls: number;
  deniedWrites: number;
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
  /** 把這一關實際操作留下的證據收進任務目錄，回傳收進去的檔案。 */
  collectEvidence(taskId: string): string[];
  /** 目前驗收測試每個檔案的雜湊值。 */
  hashAcceptance(): Record<string, string>;
  commit(message: string): void;
  saveState(state: TaskState): void;
  logFailure(entry: { task: string; station: string; attempt: number; check: string; detail: string }): void;
  now(): number;
}

/** 越界：agent 改到了可寫範圍以外的檔案。這代表 harness 有洞，立刻停止、不重試。 */
export const BOUNDS = "bounds";
/** 竄改：人核准之後，驗收測試被新增、修改或刪除。同樣立刻停止、不重試。 */
export const TAMPERED = "acceptance-tampered";
/** 對話本身沒有正常結束。 */
export const SESSION = "session";
/** 這一關一定要留下改動，對話結束後卻什麼都沒改。 */
export const NO_CHANGE = "no-change";

const NO_SESSION: SessionOutcome = { costUsd: 0, turns: 0, gateCalls: 0, deniedWrites: 0, error: null };

export function initialState(id: string, pipeline: string[]): TaskState {
  return {
    id,
    status: "running",
    stopReason: null,
    pipeline,
    stationIndex: 0,
    attempts: [],
    countFrom: 0,
    costUsd: 0,
    elapsedMs: 0,
    lastFailure: null,
    approvedHashes: null,
    evidence: [],
  };
}

/** 人核准驗收測試：記下當下的雜湊值，任務回到執行中。 */
export function approve(state: TaskState, hashes: Record<string, string>): TaskState {
  if (state.status !== "awaiting-approval") {
    throw new Error(`任務 ${state.id} 目前不是等待核准的狀態（${state.status}）`);
  }
  return { ...state, status: "running", approvedHashes: hashes };
}

/** 與核准時相比，驗收測試有哪些檔案被修改、刪除或新增；沒有差異時回傳 null。 */
function tampering(approved: Record<string, string>, current: Record<string, string>): string | null {
  const changes = [
    ...Object.keys(approved).map((file) =>
      current[file] === undefined ? `刪除：${file}` : current[file] === approved[file] ? null : `修改：${file}`,
    ),
    ...Object.keys(current).map((file) => (approved[file] === undefined ? `新增：${file}` : null)),
  ].filter((change) => change !== null);
  return changes.length === 0 ? null : `驗收測試與核准時的內容不符\n${changes.join("\n")}`;
}

/** 從任務需求裡讀出級別（一行「級別：中」），回傳該級別要跑的關卡。 */
export function parseLevel(taskMarkdown: string, levels: Record<string, string[]>): string[] {
  const level = /^級別[:：]\s*(\S+)\s*$/m.exec(taskMarkdown)?.[1];
  const available = Object.keys(levels).join("、");
  if (level === undefined) {
    throw new Error(`任務需求裡沒有標明級別。請加上一行「級別：」，可用的級別：${available}`);
  }
  const pipeline = levels[level];
  if (pipeline === undefined) {
    throw new Error(`沒有「${level}」這個級別。可用的級別：${available}`);
  }
  return pipeline;
}

/**
 * 路徑（相對於 repo 根目錄）是否落在允許的 glob 內、且不在排除的 glob 內。
 * 跳出根目錄的路徑一律不允許。
 */
export function isWritable(file: string, globs: readonly string[], except: readonly string[] = []): boolean {
  const normalized = path.normalize(file);
  if (path.isAbsolute(normalized) || normalized.startsWith("..")) {
    return false;
  }
  const matches = (glob: string): boolean => path.matchesGlob(normalized, glob);
  return globs.some(matches) && !except.some(matches);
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

/** 一次對話收到的全部內容：專案規則、該關合約、需求、目前的失敗訊息。 */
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
    sections.push(`# 目前的檢查結果\n\n這一關的檢查目前失敗如下。工作目錄是最新的狀態，請從這裡開始修正。\n\n${parts.lastFailure}`);
  }
  return sections.join("\n\n---\n\n");
}

function describe(outcome: CheckOutcome): string {
  return `FAIL ${String(outcome.failedCheck)}\n${outcome.detail}`;
}

export async function runTask(
  task: { requirement: string; projectRules: string },
  config: PipelineConfig,
  initial: TaskState,
  deps: Deps,
  /**
   * step：一次呼叫最多讓一關開對話。那一關通過後，後面不用開對話就通過的關卡會接著跑完；
   * 遇到下一個需要開對話的關卡就回傳（狀態仍是 running），留給下一次呼叫。同一關的重試不受影響。
   */
  options: { step?: boolean } = {},
): Promise<TaskState> {
  let state: TaskState = { ...initial, status: "running", stopReason: null };
  let conversed = false;
  const finish = (status: "done" | "stopped", reason: string | null): TaskState => {
    state = { ...state, status, stopReason: reason };
    deps.saveState(state);
    return state;
  };

  for (;;) {
    const station = state.pipeline[state.stationIndex];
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
    // 開工前先核對一次：驗收測試已經被動過的話，不必花一段對話才發現。
    const tamperedBefore = state.approvedHashes === null ? null : tampering(state.approvedHashes, deps.hashAcceptance());
    if (tamperedBefore !== null) {
      deps.logFailure({ task: state.id, station, attempt, check: TAMPERED, detail: tamperedBefore });
      return finish("stopped", tamperedBefore);
    }
    const startedAt = deps.now();
    let session = NO_SESSION;
    let outcome: CheckOutcome | null = null;

    // 不開對話的關卡：由編排器自己跑檢查，結果就是這一關的結果。
    if (!stationConfig.conversation) {
      outcome = await deps.runChecks(stationConfig.checks);
    }

    // 這一關剛開始、而且它的工作只是讓檢查通過：先跑檢查，已經通過就不開對話。
    if (outcome === null && stationConfig.skipIfPassing && state.lastFailure === null) {
      const before = await deps.runChecks(stationConfig.checks);
      if (before.failedCheck === null) {
        outcome = before;
      } else {
        state = { ...state, lastFailure: describe(before) };
      }
    }
    const skipped = outcome !== null;

    if (outcome === null && options.step === true && conversed) {
      deps.saveState(state);
      return state;
    }

    if (outcome === null) {
      session = await deps.runSession({
        station,
        attempt,
        checks: stationConfig.checks,
        writable: stationConfig.writable,
        except: stationConfig.except,
        prompt: buildPrompt({
          projectRules: task.projectRules,
          contract: deps.readContract(stationConfig.contract),
          requirement: task.requirement,
          lastFailure: state.lastFailure,
        }),
      });
      const changed = deps.changedFiles();
      const outside = changed.filter(
        (file) =>
          !isWritable(file, stationConfig.writable, stationConfig.except) &&
          !isWritable(file, config.orchestratorOwned),
      );
      const tamperedAfter = state.approvedHashes === null ? null : tampering(state.approvedHashes, deps.hashAcceptance());
      if (outside.length > 0) {
        outcome = { failedCheck: BOUNDS, detail: `改到了這一關可寫範圍以外的檔案：\n${outside.join("\n")}` };
      } else if (tamperedAfter !== null) {
        outcome = { failedCheck: TAMPERED, detail: tamperedAfter };
      } else if (session.error !== null) {
        outcome = { failedCheck: SESSION, detail: session.error };
      } else if (stationConfig.mustChange && changed.every((file) => isWritable(file, config.orchestratorOwned))) {
        outcome = { failedCheck: NO_CHANGE, detail: "這一關結束時沒有留下任何改動。請依任務需求完成工作。" };
      } else {
        outcome = await deps.runChecks(stationConfig.checks);
      }
    }

    const durationMs = deps.now() - startedAt;
    const record: Attempt = {
      station,
      attempt,
      failedCheck: outcome.failedCheck,
      skipped,
      costUsd: session.costUsd,
      turns: session.turns,
      durationMs,
      gateCalls: session.gateCalls,
      deniedWrites: session.deniedWrites,
    };
    state = {
      ...state,
      attempts: [...state.attempts, record],
      costUsd: state.costUsd + session.costUsd,
      elapsedMs: state.elapsedMs + durationMs,
      lastFailure: outcome.failedCheck === null ? null : describe(outcome),
    };

    if (outcome.failedCheck === null) {
      const awaiting = stationConfig.requiresApproval;
      state = {
        ...state,
        stationIndex: state.stationIndex + 1,
        status: awaiting ? "awaiting-approval" : "running",
        evidence: stationConfig.evidence ? [...state.evidence, ...deps.collectEvidence(state.id)] : state.evidence,
      };
      deps.saveState(state);
      const how = !stationConfig.conversation ? "（由編排器執行，不開對話）" : skipped ? "（檢查已通過，未開對話）" : "";
      deps.commit(`[${state.id}] ${station} 通過${how}`);
      if (awaiting) {
        return state;
      }
      conversed = conversed || !skipped;
      continue;
    }

    deps.logFailure({ task: state.id, station, attempt, check: outcome.failedCheck, detail: outcome.detail });
    if (outcome.failedCheck === BOUNDS || outcome.failedCheck === TAMPERED) {
      return finish("stopped", outcome.detail);
    }
    if (!stationConfig.conversation) {
      // 沒有 agent 可以修：停下來，把失敗訊息留在狀態檔給人看。
      return finish("stopped", `「${station}」沒有通過：${outcome.failedCheck}`);
    }
    deps.saveState(state);
  }
}
