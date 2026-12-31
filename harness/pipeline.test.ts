import { describe, expect, it } from "vitest";
import { buildPrompt, initialState, isWritable, parseGateOutput, runTask } from "./pipeline.ts";
import type { CheckOutcome, Deps, PipelineConfig, SessionInput, SessionOutcome, TaskState } from "./pipeline.ts";

const CONFIG: PipelineConfig = {
  model: "test-model",
  limits: {
    attemptsPerStation: 3,
    sameCheckInARow: 2,
    taskBudgetUsd: 10,
    taskMinutes: 60,
    sessionTurns: 30,
    sessionBudgetUsd: 2,
    sessionMinutes: 15,
  },
  writable: ["packages/*/src/**"],
  orchestratorOwned: ["harness/tasks/**", "harness/failures/**"],
  pipeline: ["writer", "strengthener"],
  stations: {
    writer: { contract: "writer.md", checks: ["lint", "test"] },
    strengthener: { contract: "strengthener.md", checks: ["lint", "test", "mutation"] },
  },
};

const TASK = { requirement: "把 4 人分成兩隊", projectRules: "專案規則" };
const PASS: CheckOutcome = { failedCheck: null, detail: "" };
const OK: SessionOutcome = { costUsd: 0.5, turns: 5, error: null };

function fail(check: string): CheckOutcome {
  return { failedCheck: check, detail: `${check} 的錯誤訊息` };
}

/** 假的外部世界：照劇本回傳對話與檢查的結果，並記下編排器做了什麼。 */
function fake(script: { sessions?: SessionOutcome[]; checks?: CheckOutcome[]; changed?: string[][]; msPerSession?: number }) {
  const sessions: SessionInput[] = [];
  const checksRun: string[][] = [];
  const commits: string[] = [];
  const saved: TaskState[] = [];
  const failures: { station: string; attempt: number; check: string }[] = [];
  let clock = 0;
  const deps: Deps = {
    runSession: (input) => {
      sessions.push(input);
      clock += script.msPerSession ?? 1000;
      return Promise.resolve(script.sessions?.[sessions.length - 1] ?? OK);
    },
    runChecks: (checks) => {
      checksRun.push(checks);
      return Promise.resolve(script.checks?.[checksRun.length - 1] ?? PASS);
    },
    readContract: (file) => `合約：${file}`,
    changedFiles: () => script.changed?.[sessions.length - 1] ?? ["packages/core/src/teams.ts", "harness/tasks/t1/state.json"],
    commit: (message) => {
      commits.push(message);
    },
    saveState: (state) => {
      saved.push(state);
    },
    logFailure: ({ station, attempt, check }) => {
      failures.push({ station, attempt, check });
    },
    now: () => clock,
  };
  return { deps, sessions, checksRun, commits, saved, failures };
}

describe("isWritable", () => {
  const globs = ["packages/*/src/**", "harness/tasks/**"];

  it("可寫範圍內的檔案可以寫", () => {
    expect(isWritable("packages/core/src/teams.ts", globs)).toBe(true);
    expect(isWritable("harness/tasks/t1/state.json", globs)).toBe(true);
  });

  it("範圍外的檔案不能寫", () => {
    expect(isWritable("harness/gate.ts", globs)).toBe(false);
    expect(isWritable("packages/core/vitest.config.ts", globs)).toBe(false);
    expect(isWritable("CLAUDE.md", globs)).toBe(false);
  });

  it("用 .. 繞出去或絕對路徑一律不能寫", () => {
    expect(isWritable("packages/core/src/../../../harness/gate.ts", globs)).toBe(false);
    expect(isWritable("../outside.ts", globs)).toBe(false);
    expect(isWritable("/etc/passwd", globs)).toBe(false);
  });
});

describe("parseGateOutput", () => {
  it("結束碼為 0 就是通過，不看輸出內容", () => {
    expect(parseGateOutput(true, "FAIL lint")).toEqual({ failedCheck: null, detail: "" });
  });

  it("失敗時找出是哪一項檢查", () => {
    expect(parseGateOutput(false, "PASS ruler\nFAIL lint\n某個錯誤\n")).toEqual({
      failedCheck: "lint",
      detail: "PASS ruler\nFAIL lint\n某個錯誤",
    });
  });

  it("失敗但輸出看不出是哪一項時歸為 gate", () => {
    expect(parseGateOutput(false, "程式當掉了").failedCheck).toBe("gate");
  });
});

describe("buildPrompt", () => {
  const parts = { projectRules: "規則", contract: "合約", requirement: "需求" };

  it("包含專案規則、合約與需求", () => {
    const prompt = buildPrompt({ ...parts, lastFailure: null });
    expect(prompt).toContain("規則");
    expect(prompt).toContain("合約");
    expect(prompt).toContain("# 任務需求\n\n需求");
    expect(prompt).not.toContain("失敗訊息");
  });

  it("有上一次的失敗訊息時附在最後", () => {
    expect(buildPrompt({ ...parts, lastFailure: "FAIL lint" })).toContain("# 上一次嘗試的失敗訊息");
  });
});

describe("runTask", () => {
  it("每一關通過就 commit 並進下一關，全部通過後完成", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("done");
    expect(state.stationIndex).toBe(2);
    expect(world.commits).toEqual(["[t1] writer 通過", "[t1] strengthener 通過"]);
    expect(world.checksRun).toEqual([
      ["lint", "test"],
      ["lint", "test", "mutation"],
    ]);
    expect(state.costUsd).toBe(1);
    expect(state.elapsedMs).toBe(2000);
    expect(world.saved.at(-1)).toEqual(state);
  });

  it("每一次對話只收到該關的合約、需求與專案規則", async () => {
    const world = fake({});
    await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(world.sessions[0]?.prompt).toContain("合約：writer.md");
    expect(world.sessions[0]?.prompt).not.toContain("strengthener.md");
    expect(world.sessions[1]?.prompt).toContain("合約：strengthener.md");
    expect(world.sessions[1]?.prompt).toContain("把 4 人分成兩隊");
  });

  it("失敗時把失敗訊息交給同一關的下一次嘗試，通過後就不再帶", async () => {
    const world = fake({ checks: [fail("lint"), PASS, PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station, attempt }) => [station, attempt])).toEqual([
      ["writer", 1],
      ["writer", 2],
      ["strengthener", 1],
    ]);
    expect(world.sessions[1]?.prompt).toContain("FAIL lint\nlint 的錯誤訊息");
    expect(world.sessions[2]?.prompt).not.toContain("失敗訊息");
    expect(world.failures).toEqual([{ station: "writer", attempt: 1, check: "lint" }]);
    expect(world.commits).toHaveLength(2);
  });

  it("連續 2 次失敗在同一項檢查就停止", async () => {
    const world = fake({ checks: [fail("lint"), fail("lint"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("「writer」連續 2 次失敗在同一項檢查：lint");
    expect(world.sessions).toHaveLength(2);
    expect(world.commits).toEqual([]);
  });

  it("同一關失敗 3 次就停止，即使每次失敗的檢查不同", async () => {
    const world = fake({ checks: [fail("lint"), fail("test"), fail("typecheck"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("「writer」已失敗 3 次");
    expect(world.sessions).toHaveLength(3);
  });

  it("前一關的失敗次數不算到下一關", async () => {
    const world = fake({ checks: [fail("lint"), fail("test"), PASS, fail("mutation"), fail("coverage"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions).toHaveLength(6);
  });

  it("費用達到任務上限就停止", async () => {
    const world = fake({ sessions: [{ costUsd: 10, turns: 30, error: null }], checks: [fail("lint")] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("費用 10.00 美元，已達任務上限 10 美元");
    expect(world.sessions).toHaveLength(1);
  });

  it("時間達到任務上限就停止", async () => {
    const world = fake({ msPerSession: 60 * 60_000, checks: [fail("lint")] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("已執行 60 分鐘，已達任務上限 60 分鐘");
  });

  it("改到可寫範圍以外的檔案就立刻停止：不跑檢查、不重試、不 commit", async () => {
    const world = fake({ changed: [["packages/core/src/teams.ts", "harness/gate.ts"]] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("改到了可寫範圍以外的檔案：\nharness/gate.ts");
    expect(world.checksRun).toEqual([]);
    expect(world.sessions).toHaveLength(1);
    expect(world.commits).toEqual([]);
    expect(world.failures).toEqual([{ station: "writer", attempt: 1, check: "bounds" }]);
  });

  it("對話沒有正常結束時算一次失敗，不跑檢查", async () => {
    const world = fake({ sessions: [{ costUsd: 0.2, turns: 3, error: "對話逾時" }] });
    const state = await runTask(TASK, CONFIG, initialState("t1"), world.deps);

    expect(state.status).toBe("done");
    expect(state.attempts[0]).toMatchObject({ station: "writer", attempt: 1, failedCheck: "session" });
    expect(world.sessions[1]?.prompt).toContain("FAIL session\n對話逾時");
    expect(world.checksRun).toHaveLength(2);
  });

  it("從狀態檔接續：已通過的關卡不重跑", async () => {
    const world = fake({});
    const resumed: TaskState = { ...initialState("t1"), stationIndex: 1, costUsd: 0.5 };
    const state = await runTask(TASK, CONFIG, resumed, world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["strengthener"]);
    expect(state.costUsd).toBe(1);
  });

  it("人介入後重新啟動：countFrom 之前的失敗不計入停止條件，但嘗試編號接續", async () => {
    const stopped = await runTask(TASK, CONFIG, initialState("t1"), fake({ checks: [fail("lint"), fail("lint")] }).deps);
    expect(stopped.status).toBe("stopped");

    const world = fake({});
    const state = await runTask(TASK, CONFIG, { ...stopped, countFrom: stopped.attempts.length }, world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions[0]).toMatchObject({ station: "writer", attempt: 3 });
    expect(world.sessions[0]?.prompt).toContain("FAIL lint");
  });

  it("設定檔缺少某一關時丟出錯誤", async () => {
    const broken = { ...CONFIG, pipeline: ["missing"] };
    await expect(runTask(TASK, broken, initialState("t1"), fake({}).deps)).rejects.toThrow("設定檔裡沒有「missing」這一關");
  });
});
