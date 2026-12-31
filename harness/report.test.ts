import { describe, expect, it } from "vitest";
import { initialState } from "./pipeline.ts";
import type { Attempt, TaskState } from "./pipeline.ts";
import { statusReport, stepLine, stepResult } from "./report.ts";

const PIPELINE = ["spec", "writer", "cleaner"];

function attempt(station: string): Attempt {
  return {
    station,
    attempt: 1,
    failedCheck: null,
    skipped: false,
    costUsd: 0.2,
    turns: 9,
    durationMs: 1000,
    gateCalls: 1,
    deniedWrites: 0,
  };
}

function state(overrides: Partial<TaskState> = {}): TaskState {
  return { ...initialState("t1", PIPELINE), ...overrides };
}

describe("stepResult", () => {
  it("還沒跑過任何一關", () => {
    expect(stepResult(state())).toEqual({
      task: "t1",
      status: "running",
      station: null,
      next: "spec",
      attempts: 0,
      costUsd: 0,
      stopReason: null,
    });
  });

  it("回報最後跑的關卡、下一關與四捨五入到分的費用", () => {
    const result = stepResult(state({ stationIndex: 2, attempts: [attempt("spec"), attempt("writer")], costUsd: 0.4251 }));
    expect(result).toMatchObject({ station: "writer", next: "cleaner", attempts: 2, costUsd: 0.43 });
  });

  it("全部跑完後沒有下一關", () => {
    expect(stepResult(state({ status: "done", stationIndex: 3 })).next).toBeNull();
  });

  it("stepLine 是固定前綴加上一行 JSON", () => {
    const line = stepLine(state({ status: "stopped", stopReason: "超過預算" }));
    expect(line.startsWith("STEP_RESULT {")).toBe(true);
    expect(line).not.toContain("\n");
    expect(JSON.parse(line.slice("STEP_RESULT ".length))).toMatchObject({ status: "stopped", stopReason: "超過預算" });
  });
});

describe("statusReport", () => {
  it("沒有任務", () => {
    expect(statusReport([])).toBe("沒有任何任務。");
  });

  it("標出已通過、正在跑與還沒輪到的關卡", () => {
    const report = statusReport([
      { where: "主目錄", state: state({ stationIndex: 1, attempts: [attempt("spec")], costUsd: 0.2 }) },
    ]);
    expect(report).toBe("t1（主目錄）　進行中　✔ spec  ▶ writer  · cleaner　1 次嘗試、0.20 美元");
  });

  it("等待核准時下一關還沒開始", () => {
    const report = statusReport([{ where: "worktree", state: state({ status: "awaiting-approval", stationIndex: 1 }) }]);
    expect(report).toContain("等待核准　✔ spec  · writer  · cleaner");
  });

  it("完成的任務每一關都打勾", () => {
    expect(statusReport([{ where: "主目錄", state: state({ status: "done", stationIndex: 3 }) }])).toContain(
      "完成　✔ spec  ✔ writer  ✔ cleaner",
    );
  });

  it("停止的任務多一行原因，多個任務各佔一行", () => {
    const report = statusReport([
      { where: "主目錄", state: state({ status: "stopped", stopReason: "超過預算" }) },
      { where: "主目錄", state: { ...state({ status: "stopped" }), id: "t2" } },
    ]);
    expect(report.split("\n")).toEqual([
      "t1（主目錄）　停止　▶ spec  · writer  · cleaner　0 次嘗試、0.00 美元",
      "    原因：超過預算",
      "t2（主目錄）　停止　▶ spec  · writer  · cleaner　0 次嘗試、0.00 美元",
      "    原因：（沒有記錄）",
    ]);
  });
});
