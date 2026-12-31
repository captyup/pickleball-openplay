import { describe, expect, it } from "vitest";
import { issueNumber, issueTaskId, prBody, prTitle, stopComment, taskFromIssue } from "./github.ts";
import { initialState } from "./pipeline.ts";
import type { Attempt, TaskState } from "./pipeline.ts";

const ISSUE = { number: 12, title: " 等待名單 ", body: "級別：中\n\n內容\n\n", author: "captyup" };

function attempt(overrides: Partial<Attempt>): Attempt {
  return {
    station: "writer",
    attempt: 1,
    failedCheck: null,
    skipped: false,
    costUsd: 0.2,
    turns: 9,
    durationMs: 35_400,
    gateCalls: 1,
    deniedWrites: 0,
    ...overrides,
  };
}

function state(id: string, overrides: Partial<TaskState> = {}): TaskState {
  return { ...initialState(id, ["writer", "cleaner"]), ...overrides };
}

describe("issue 與任務編號", () => {
  it("issue 建立的任務編號是 issue-<號碼>，並且可以反推回來", () => {
    expect(issueTaskId(12)).toBe("issue-12");
    expect(issueNumber("issue-12")).toBe(12);
  });

  it.each(["waiting-list", "issue-", "issue-12a", "my-issue-12"])("%s 不是 issue 任務", (id) => {
    expect(issueNumber(id)).toBeNull();
  });
});

describe("taskFromIssue", () => {
  it("標題變成第一行，附上來源，內文原樣保留", () => {
    expect(taskFromIssue(ISSUE, ["captyup"])).toBe("# 等待名單\n\n來源：#12\n\n級別：中\n\n內容\n");
  });

  it("作者不在名單內就拒絕", () => {
    expect(() => taskFromIssue({ ...ISSUE, author: "stranger" }, ["captyup", "other"])).toThrow(
      "issue #12 的作者是 stranger，不在允許的名單內（captyup、other）",
    );
  });
});

describe("prTitle", () => {
  it("取任務需求的第一個標題", () => {
    expect(prTitle("前言\n#  等待名單 \n\n## 要做的事\n", "t1")).toBe("等待名單（由編排器產出）");
  });

  it("沒有標題就用任務編號", () => {
    expect(prTitle("沒有標題", "t1")).toBe("t1（由編排器產出）");
  });
});

describe("prBody", () => {
  it("列出每次嘗試與合計費用", () => {
    const body = prBody(
      state("t1", {
        costUsd: 0.2,
        attempts: [
          attempt({ failedCheck: "lint" }),
          attempt({ attempt: 2 }),
          attempt({ station: "cleaner", skipped: true, turns: 0, costUsd: 0, durationMs: 9_600 }),
        ],
      }),
    );

    expect(body).toContain("編排器（`pnpm task t1`）的產出。需求原文在 `harness/tasks/t1/task.md`");
    expect(body).toContain("| writer | 1 | 失敗：lint | 9 | 0 | 0.20 | 35 秒 |");
    expect(body).toContain("| writer | 2 | 通過 | 9 | 0 | 0.20 | 35 秒 |");
    expect(body).toContain("| cleaner | 1 | 檢查原本就通過，沒開對話 | 0 | 0 | 0.00 | 10 秒 |");
    expect(body).toContain("合計 0.20 美元。");
    expect(body).not.toContain("Closes");
    expect(body).not.toContain("有寫入被拒絕");
    expect(body.startsWith("## 這個 PR 是怎麼產生的")).toBe(true);
    expect(body).not.toContain("驗收測試");
  });

  it("有寫入被拒絕時，在最上面提醒並列出次數", () => {
    const body = prBody(
      state("t1", { attempts: [attempt({ deniedWrites: 2 }), attempt({ station: "cleaner", deniedWrites: 1 })] }),
    );

    expect(body.startsWith("## ⚠️ 有寫入被拒絕\n\nagent 有 3 次嘗試寫入可寫範圍以外的檔案")).toBe(true);
    expect(body).toContain("| writer | 1 | 通過 | 9 | 2 | 0.20 | 35 秒 |");
  });

  it("列出 QA 關留下的截圖", () => {
    const body = prBody(state("t1", { evidence: ["harness/tasks/t1/qa/home.png"] }));
    expect(body).toContain("## QA 關留下的截圖\n\n- `harness/tasks/t1/qa/home.png`");
  });

  it("issue 任務會關閉對應的 issue", () => {
    expect(prBody(state("issue-12"))).toContain("\nCloses #12\n");
  });

  it("列出人核准過的驗收測試", () => {
    const body = prBody(state("t1", { approvedHashes: { "packages/core/acceptance/a.test.ts": "abc" } }));
    expect(body).toContain("## 人核准過的驗收測試\n\n- `packages/core/acceptance/a.test.ts`");
  });
});

describe("stopComment", () => {
  it("說明原因、附上嘗試紀錄與失敗訊息的最後 30 行，以及怎麼重新啟動", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${String(index + 1)}`);
    const comment = stopComment(
      state("issue-12", {
        status: "stopped",
        stopReason: "writer 連續 2 次失敗在同一項檢查：lint",
        attempts: [attempt({ failedCheck: "lint" })],
        lastFailure: `${lines.join("\n")}\n`,
      }),
    );

    expect(comment).toContain("編排器在任務 `issue-12` 停下來了");
    expect(comment).toContain("**原因**：writer 連續 2 次失敗在同一項檢查：lint");
    expect(comment).toContain("| writer | 1 | 失敗：lint |");
    expect(comment).toContain("```\nline 11\n");
    expect(comment).toContain("line 40\n```");
    expect(comment).not.toContain("line 10\n");
    expect(comment).toContain("`pnpm task issue-12 --resume`");
  });

  it("沒有原因與失敗訊息時也能產生", () => {
    const comment = stopComment(state("issue-12", { status: "stopped" }));
    expect(comment).toContain("**原因**：（沒有記錄）");
    expect(comment).not.toContain("```");
  });
});
