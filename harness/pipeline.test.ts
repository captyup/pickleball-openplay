import { describe, expect, it } from "vitest";
import { approve, buildPrompt, initialState, isWritable, parseGateOutput, parseLevel, runTask } from "./pipeline.ts";
import type { CheckOutcome, Deps, PipelineConfig, SessionInput, SessionOutcome, TaskState } from "./pipeline.ts";

const SRC = ["packages/*/src/**"];
const TESTS = ["**/*.test.ts"];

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
  orchestratorOwned: ["harness/tasks/**", "harness/failures/**"],
  acceptance: ["packages/*/acceptance/**"],
  issueAuthors: ["captyup"],
  levels: { 小: ["writer", "cleaner"], 中: ["writer", "cleaner", "strengthener"] },
  stations: {
    spec: {
      contract: "spec.md",
      checks: ["acceptance-red"],
      writable: ["packages/*/acceptance/**"],
      except: [],
      skipIfPassing: false,
      requiresApproval: true,
      mustChange: true,
      conversation: true,
      evidence: false,
    },
    writer: {
      contract: "writer.md",
      checks: ["lint", "test"],
      writable: SRC,
      except: [],
      skipIfPassing: false,
      requiresApproval: false,
      mustChange: true,
      conversation: true,
      evidence: false,
    },
    cleaner: {
      contract: "cleaner.md",
      checks: ["complexity", "test"],
      writable: SRC,
      except: TESTS,
      skipIfPassing: true,
      requiresApproval: false,
      mustChange: false,
      conversation: true,
      evidence: false,
    },
    strengthener: {
      contract: "strengthener.md",
      checks: ["lint", "test", "mutation"],
      writable: SRC,
      except: [],
      skipIfPassing: false,
      requiresApproval: false,
      mustChange: false,
      conversation: true,
      evidence: false,
    },
    qa: {
      contract: "",
      checks: ["e2e"],
      writable: [],
      except: [],
      skipIfPassing: false,
      requiresApproval: false,
      mustChange: false,
      conversation: false,
      evidence: true,
    },
  },
};

/** 多數測試用的兩關流程：兩關都一定會開對話。 */
const TWO = ["writer", "strengthener"];

const TASK = { requirement: "把 4 人分成兩隊", projectRules: "專案規則" };
const HASHES = { "packages/core/acceptance/draw.test.ts": "aaa" };
const SPEC_CHANGED = ["packages/core/acceptance/draw.test.ts", "harness/tasks/t1/state.json"];
const PASS: CheckOutcome = { failedCheck: null, detail: "" };
const OK: SessionOutcome = { costUsd: 0.5, turns: 5, gateCalls: 2, deniedWrites: 0, error: null };

function fail(check: string): CheckOutcome {
  return { failedCheck: check, detail: `${check} 的錯誤訊息` };
}

/** 假的外部世界：照劇本回傳對話與檢查的結果，並記下編排器做了什麼。 */
function fake(script: {
  sessions?: SessionOutcome[];
  checks?: CheckOutcome[];
  changed?: string[][];
  hashes?: Record<string, string>[];
  hashesBefore?: Record<string, string>;
  msPerSession?: number;
}) {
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
    collectEvidence: (taskId) => [`harness/tasks/${taskId}/qa/home.png`],
    hashAcceptance: () => script.hashes?.[sessions.length - 1] ?? (sessions.length === 0 ? script.hashesBefore : undefined) ?? HASHES,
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

  it("排除清單裡的檔案不能寫，即使落在可寫範圍內", () => {
    expect(isWritable("packages/core/src/teams.test.ts", SRC, TESTS)).toBe(false);
    expect(isWritable("packages/core/src/teams.ts", SRC, TESTS)).toBe(true);
  });

  it("用 .. 繞出去或絕對路徑一律不能寫", () => {
    expect(isWritable("packages/core/src/../../../harness/gate.ts", globs)).toBe(false);
    expect(isWritable("../outside.ts", globs)).toBe(false);
    expect(isWritable("/etc/passwd", globs)).toBe(false);
  });
});

describe("parseLevel", () => {
  it("依任務需求裡的級別回傳要跑的關卡", () => {
    expect(parseLevel("# 標題\n\n級別：小\n\n內容", CONFIG.levels)).toEqual(["writer", "cleaner"]);
    expect(parseLevel("級別: 中", CONFIG.levels)).toEqual(["writer", "cleaner", "strengthener"]);
  });

  it("沒有標明級別時丟出錯誤，並列出可用的級別", () => {
    expect(() => parseLevel("# 只有標題", CONFIG.levels)).toThrow("任務需求裡沒有標明級別。請加上一行「級別：」，可用的級別：小、中");
  });

  it("級別不存在時丟出錯誤", () => {
    expect(() => parseLevel("級別：全", CONFIG.levels)).toThrow("沒有「全」這個級別。可用的級別：小、中");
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
    expect(prompt).not.toContain("目前的檢查結果");
  });

  it("有失敗訊息時附在最後", () => {
    expect(buildPrompt({ ...parts, lastFailure: "FAIL lint" })).toContain("# 目前的檢查結果");
  });
});

describe("runTask", () => {
  it("每一關通過就 commit 並進下一關，全部通過後完成", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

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
    await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(world.sessions[0]?.prompt).toContain("合約：writer.md");
    expect(world.sessions[0]?.prompt).not.toContain("strengthener.md");
    expect(world.sessions[1]?.prompt).toContain("合約：strengthener.md");
    expect(world.sessions[1]?.prompt).toContain("把 4 人分成兩隊");
  });

  it("失敗時把失敗訊息交給同一關的下一次嘗試，通過後就不再帶", async () => {
    const world = fake({ checks: [fail("lint"), PASS, PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station, attempt }) => [station, attempt])).toEqual([
      ["writer", 1],
      ["writer", 2],
      ["strengthener", 1],
    ]);
    expect(world.sessions[1]?.prompt).toContain("FAIL lint\nlint 的錯誤訊息");
    expect(world.sessions[2]?.prompt).not.toContain("目前的檢查結果");
    expect(world.failures).toEqual([{ station: "writer", attempt: 1, check: "lint" }]);
    expect(world.commits).toHaveLength(2);
  });

  it("連續 2 次失敗在同一項檢查就停止", async () => {
    const world = fake({ checks: [fail("lint"), fail("lint"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("「writer」連續 2 次失敗在同一項檢查：lint");
    expect(world.sessions).toHaveLength(2);
    expect(world.commits).toEqual([]);
  });

  it("同一關失敗 3 次就停止，即使每次失敗的檢查不同", async () => {
    const world = fake({ checks: [fail("lint"), fail("test"), fail("typecheck"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("「writer」已失敗 3 次");
    expect(world.sessions).toHaveLength(3);
  });

  it("前一關的失敗次數不算到下一關", async () => {
    const world = fake({ checks: [fail("lint"), fail("test"), PASS, fail("mutation"), fail("coverage"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions).toHaveLength(6);
  });

  it("費用達到任務上限就停止", async () => {
    const world = fake({ sessions: [{ ...OK, costUsd: 10 }], checks: [fail("lint")] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("費用 10.00 美元，已達任務上限 10 美元");
    expect(world.sessions).toHaveLength(1);
  });

  it("時間達到任務上限就停止", async () => {
    const world = fake({ msPerSession: 60 * 60_000, checks: [fail("lint")] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("已執行 60 分鐘，已達任務上限 60 分鐘");
  });

  it("改到可寫範圍以外的檔案就立刻停止：不跑檢查、不重試、不 commit", async () => {
    const world = fake({ changed: [["packages/core/src/teams.ts", "harness/gate.ts"]] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("改到了這一關可寫範圍以外的檔案：\nharness/gate.ts");
    expect(world.checksRun).toEqual([]);
    expect(world.sessions).toHaveLength(1);
    expect(world.commits).toEqual([]);
    expect(world.failures).toEqual([{ station: "writer", attempt: 1, check: "bounds" }]);
  });

  it("對話沒有正常結束時算一次失敗，不跑檢查", async () => {
    const world = fake({ sessions: [{ ...OK, error: "對話逾時" }] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps);

    expect(state.status).toBe("done");
    expect(state.attempts[0]).toMatchObject({ station: "writer", attempt: 1, failedCheck: "session" });
    expect(world.sessions[1]?.prompt).toContain("FAIL session\n對話逾時");
    expect(world.checksRun).toHaveLength(2);
  });

  it("從狀態檔接續：已通過的關卡不重跑", async () => {
    const world = fake({});
    const resumed: TaskState = { ...initialState("t1", TWO), stationIndex: 1, costUsd: 0.5 };
    const state = await runTask(TASK, CONFIG, resumed, world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["strengthener"]);
    expect(state.costUsd).toBe(1);
  });

  it("人介入後重新啟動：countFrom 之前的失敗不計入停止條件，但嘗試編號接續", async () => {
    const stopped = await runTask(TASK, CONFIG, initialState("t1", TWO), fake({ checks: [fail("lint"), fail("lint")] }).deps);
    expect(stopped.status).toBe("stopped");

    const world = fake({});
    const state = await runTask(TASK, CONFIG, { ...stopped, countFrom: stopped.attempts.length }, world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions[0]).toMatchObject({ station: "writer", attempt: 3 });
    expect(world.sessions[0]?.prompt).toContain("FAIL lint");
  });

  it("設定檔缺少某一關時丟出錯誤", async () => {
    await expect(runTask(TASK, CONFIG, initialState("t1", ["missing"]), fake({}).deps)).rejects.toThrow("設定檔裡沒有「missing」這一關");
  });
  it("記錄對話中呼叫 run_gate 的次數與被拒絕的寫入次數", async () => {
    const world = fake({ sessions: [{ ...OK, gateCalls: 4, deniedWrites: 1 }] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer"]), world.deps);

    expect(state.attempts[0]).toMatchObject({ gateCalls: 4, deniedWrites: 1, skipped: false });
  });

  it("每一關只拿到自己的可寫路徑", async () => {
    const world = fake({ checks: [fail("complexity")] });
    await runTask(TASK, CONFIG, initialState("t1", ["cleaner"]), world.deps);

    expect(world.sessions[0]).toMatchObject({ writable: SRC, except: TESTS });
  });

  it("可跳過的關卡：檢查原本就通過時不開對話，直接進下一關", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer", "cleaner"]), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["writer"]);
    expect(state.attempts[1]).toMatchObject({ station: "cleaner", skipped: true, failedCheck: null, costUsd: 0, turns: 0 });
    expect(world.commits).toEqual(["[t1] writer 通過", "[t1] cleaner 通過（檢查已通過，未開對話）"]);
  });

  it("可跳過的關卡：檢查原本不通過時，把失敗訊息交給對話", async () => {
    const world = fake({ checks: [fail("complexity"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["cleaner"]), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions).toHaveLength(1);
    expect(world.sessions[0]?.prompt).toContain("FAIL complexity\ncomplexity 的錯誤訊息");
    expect(state.attempts[0]).toMatchObject({ skipped: false, failedCheck: null });
  });

  it("可跳過的關卡：重試時不再先跑一次檢查", async () => {
    const world = fake({ checks: [fail("complexity"), fail("test"), PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["cleaner"]), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions).toHaveLength(2);
    expect(world.checksRun).toHaveLength(3);
  });

  it("清理員改到測試檔算越界", async () => {
    const world = fake({ checks: [fail("complexity")], changed: [["packages/core/src/teams.test.ts"]] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["cleaner"]), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("改到了這一關可寫範圍以外的檔案：\npackages/core/src/teams.test.ts");
  });
  it("需要核准的關卡通過後停在等待核准，不進下一關", async () => {
    const world = fake({ changed: [SPEC_CHANGED] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["spec", "writer"]), world.deps);

    expect(state.status).toBe("awaiting-approval");
    expect(state.stationIndex).toBe(1);
    expect(world.sessions.map(({ station }) => station)).toEqual(["spec"]);
    expect(world.commits).toEqual(["[t1] spec 通過"]);
    expect(world.saved.at(-1)?.status).toBe("awaiting-approval");
  });

  it("核准後記下驗收測試的雜湊值，並從下一關繼續", async () => {
    const paused = await runTask(
      TASK,
      CONFIG,
      initialState("t1", ["spec", "writer"]),
      fake({ changed: [SPEC_CHANGED] }).deps,
    );
    const approved = approve(paused, HASHES);
    expect(approved).toMatchObject({ status: "running", approvedHashes: HASHES });

    const world = fake({});
    const state = await runTask(TASK, CONFIG, approved, world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["writer"]);
  });

  it("不是等待核准的任務不能核准", () => {
    expect(() => approve(initialState("t1", ["writer"]), HASHES)).toThrow("任務 t1 目前不是等待核准的狀態（running）");
  });

  it.each([
    ["被修改", { "packages/core/acceptance/draw.test.ts": "bbb" }, "修改：packages/core/acceptance/draw.test.ts"],
    ["被刪除", {}, "刪除：packages/core/acceptance/draw.test.ts"],
    [
      "多了新檔案",
      { ...HASHES, "packages/core/acceptance/extra.test.ts": "ccc" },
      "新增：packages/core/acceptance/extra.test.ts",
    ],
  ])("核准後驗收測試%s就立刻停止：不跑檢查、不重試、不 commit", async (_name, hashes, change) => {
    const world = fake({ hashes: [hashes] });
    const approved: TaskState = { ...initialState("t1", ["writer"]), approvedHashes: HASHES };
    const state = await runTask(TASK, CONFIG, approved, world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe(`驗收測試與核准時的內容不符\n${change}`);
    expect(world.checksRun).toEqual([]);
    expect(world.sessions).toHaveLength(1);
    expect(world.commits).toEqual([]);
    expect(world.failures).toEqual([{ station: "writer", attempt: 1, check: "acceptance-tampered" }]);
  });

  it("還沒核准過的任務不核對驗收測試", async () => {
    const world = fake({ hashes: [{ anything: "zzz" }] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer"]), world.deps);

    expect(state.status).toBe("done");
  });
  it("規格員改到 acceptance 以外的檔案算越界", async () => {
    const world = fake({ changed: [["packages/core/src/draw.ts"]] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["spec", "writer"]), world.deps);

    expect(state.status).toBe("stopped");
    expect(world.failures).toEqual([{ station: "spec", attempt: 1, check: "bounds" }]);
  });
  it("step：開過對話的那一關通過後，下一關也要開對話就回傳，下次從下一關接續", async () => {
    const first = fake({});
    const paused = await runTask(TASK, CONFIG, initialState("t1", TWO), first.deps, { step: true });

    expect(paused.status).toBe("running");
    expect(paused.stationIndex).toBe(1);
    expect(first.sessions.map(({ station }) => station)).toEqual(["writer"]);
    expect(first.commits).toEqual(["[t1] writer 通過"]);

    const second = fake({});
    const done = await runTask(TASK, CONFIG, paused, second.deps, { step: true });

    expect(done.status).toBe("done");
    expect(second.sessions.map(({ station }) => station)).toEqual(["strengthener"]);
  });

  it("step：同一關失敗後的重試仍在同一次呼叫裡完成", async () => {
    const world = fake({ checks: [{ failedCheck: "lint", detail: "x" }, PASS] });
    const state = await runTask(TASK, CONFIG, initialState("t1", TWO), world.deps, { step: true });

    expect(state.status).toBe("running");
    expect(state.stationIndex).toBe(1);
    expect(world.sessions.map(({ station, attempt }) => [station, attempt])).toEqual([
      ["writer", 1],
      ["writer", 2],
    ]);
  });
  it("step：後面的關卡不用開對話就通過時，同一次呼叫接著跑完", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer", "cleaner"]), world.deps, { step: true });

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["writer"]);
    expect(world.commits).toEqual(["[t1] writer 通過", "[t1] cleaner 通過（檢查已通過，未開對話）"]);
  });

  it("step：後面的關卡檢查沒過、需要開對話時，記下失敗訊息後回傳，下次直接開對話", async () => {
    const first = fake({ checks: [PASS, { failedCheck: "complexity", detail: "太複雜" }] });
    const paused = await runTask(TASK, CONFIG, initialState("t1", ["writer", "cleaner"]), first.deps, { step: true });

    expect(paused.status).toBe("running");
    expect(paused.stationIndex).toBe(1);
    expect(paused.lastFailure).toContain("太複雜");
    expect(first.sessions.map(({ station }) => station)).toEqual(["writer"]);
    expect(first.saved.at(-1)?.lastFailure).toContain("太複雜");

    const second = fake({});
    const done = await runTask(TASK, CONFIG, paused, second.deps, { step: true });

    expect(done.status).toBe("done");
    expect(second.sessions.map(({ station }) => station)).toEqual(["cleaner"]);
    expect(second.sessions[0]?.prompt).toContain("太複雜");
    expect(second.checksRun).toHaveLength(1);
  });

  it("step：前面的關卡沒開對話就通過時，同一次呼叫仍會開後面那一關的對話", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", ["cleaner", "writer"]), world.deps, { step: true });

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["writer"]);
  });
  it("開對話之前驗收測試就已經被動過：不開對話，直接停止", async () => {
    const world = fake({ hashesBefore: { "packages/core/acceptance/draw.test.ts": "bbb" } });
    const approved: TaskState = { ...initialState("t1", ["cleaner"]), approvedHashes: HASHES };
    const state = await runTask(TASK, CONFIG, approved, world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("驗收測試與核准時的內容不符\n修改：packages/core/acceptance/draw.test.ts");
    expect(world.sessions).toEqual([]);
    expect(world.checksRun).toEqual([]);
    expect(state.attempts).toEqual([]);
    expect(world.failures).toEqual([{ station: "cleaner", attempt: 1, check: "acceptance-tampered" }]);
  });

  it("一定要留下改動的關卡什麼都沒改就算失敗：不跑檢查，把原因交給下一次對話", async () => {
    const world = fake({ changed: [["harness/tasks/t1/state.json"]] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer"]), world.deps);

    expect(state.status).toBe("done");
    expect(state.attempts.map(({ failedCheck }) => failedCheck)).toEqual(["no-change", null]);
    expect(world.checksRun).toHaveLength(1);
    expect(world.sessions[1]?.prompt).toContain("這一關結束時沒有留下任何改動");
  });

  it("不要求留下改動的關卡什麼都沒改也可以通過", async () => {
    const world = fake({ checks: [fail("complexity"), PASS], changed: [[]] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["cleaner"]), world.deps);

    expect(state.status).toBe("done");
    expect(state.attempts.map(({ failedCheck }) => failedCheck)).toEqual([null]);
  });
  it("不開對話的關卡由編排器跑檢查，通過後收下證據", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer", "qa"]), world.deps);

    expect(state.status).toBe("done");
    expect(world.sessions.map(({ station }) => station)).toEqual(["writer"]);
    expect(world.checksRun.at(-1)).toEqual(["e2e"]);
    expect(state.evidence).toEqual(["harness/tasks/t1/qa/home.png"]);
    expect(state.attempts.at(-1)).toMatchObject({ station: "qa", failedCheck: null, skipped: true, turns: 0 });
    expect(world.commits).toEqual(["[t1] writer 通過", "[t1] qa 通過（由編排器執行，不開對話）"]);
  });

  it("不開對話的關卡沒通過就停止：不重試、不收證據", async () => {
    const world = fake({ checks: [PASS, fail("e2e")] });
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer", "qa"]), world.deps);

    expect(state.status).toBe("stopped");
    expect(state.stopReason).toBe("「qa」沒有通過：e2e");
    expect(state.lastFailure).toContain("e2e 的錯誤訊息");
    expect(state.evidence).toEqual([]);
    expect(state.attempts.filter(({ station }) => station === "qa")).toHaveLength(1);
    expect(world.failures).toEqual([{ station: "qa", attempt: 1, check: "e2e" }]);
  });

  it("step 模式下，不開對話的關卡會跟在前一關後面一起跑完", async () => {
    const world = fake({});
    const state = await runTask(TASK, CONFIG, initialState("t1", ["writer", "qa"]), world.deps, { step: true });

    expect(state.status).toBe("done");
  });
});
