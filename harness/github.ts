import type { TaskState } from "./pipeline.ts";

// 編排器與 GitHub 之間要交換的文字。這裡只組字串，不呼叫 gh；實際的呼叫在 orchestrator.ts。

export interface Issue {
  number: number;
  title: string;
  body: string;
  author: string;
}

const ISSUE_TASK = /^issue-(\d+)$/;

/** 從 issue 建立的任務，編號固定是 issue-<號碼>。 */
export function issueTaskId(issueNumber: number): string {
  return `issue-${String(issueNumber)}`;
}

/** 任務對應的 issue 號碼；不是從 issue 建立的任務回傳 null。 */
export function issueNumber(taskId: string): number | null {
  const match = ISSUE_TASK.exec(taskId);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/**
 * 把 issue 轉成任務需求。
 * issue 的內文會原封不動交給 agent，而公開 repo 任何人都能開 issue，
 * 所以只接受名單內的作者。
 */
export function taskFromIssue(issue: Issue, allowedAuthors: string[]): string {
  if (!allowedAuthors.includes(issue.author)) {
    throw new Error(
      `issue #${String(issue.number)} 的作者是 ${issue.author}，不在允許的名單內（${allowedAuthors.join("、")}）`,
    );
  }
  return `# ${issue.title.trim()}\n\n來源：#${String(issue.number)}\n\n${issue.body.trim()}\n`;
}

/** PR 標題取任務需求的第一個標題；沒有標題就用任務編號。 */
export function prTitle(requirement: string, taskId: string): string {
  const heading = /^#\s+(.+)$/m.exec(requirement)?.[1]?.trim();
  return `${heading ?? taskId}（由編排器產出）`;
}

function seconds(ms: number): string {
  return `${String(Math.round(ms / 1000))} 秒`;
}

function attemptRows(state: TaskState): string[] {
  return state.attempts.map(({ station, attempt, failedCheck, skipped, turns, deniedWrites, costUsd, durationMs }) => {
    const result = skipped ? "檢查原本就通過，沒開對話" : failedCheck === null ? "通過" : `失敗：${failedCheck}`;
    return `| ${station} | ${String(attempt)} | ${result} | ${String(turns)} | ${String(deniedWrites)} | ${costUsd.toFixed(2)} | ${seconds(durationMs)} |`;
  });
}

function attemptTable(state: TaskState): string {
  return [
    "| 關卡 | 第幾次 | 結果 | 輪數 | 被拒寫入 | 費用（美元，估計） | 時間 |",
    "|---|---|---|---|---|---|---|",
    ...attemptRows(state),
  ].join("\n");
}

export function prBody(state: TaskState): string {
  const issue = issueNumber(state.id);
  const approved = Object.keys(state.approvedHashes ?? {});
  const denied = state.attempts.reduce((total, { deniedWrites }) => total + deniedWrites, 0);
  return [
    ...(denied === 0
      ? []
      : [
          "## ⚠️ 有寫入被拒絕",
          "",
          `agent 有 ${String(denied)} 次嘗試寫入可寫範圍以外的檔案，被擋下了。任務需求裡可能有一部分沒有完成，審查時請對照需求原文。`,
          "",
        ]),
    "## 這個 PR 是怎麼產生的",
    "",
    `編排器（\`pnpm task ${state.id}\`）的產出。需求原文在 \`harness/tasks/${state.id}/task.md\`，完整紀錄在同目錄的 \`state.json\`。`,
    "",
    attemptTable(state),
    "",
    `合計 ${state.costUsd.toFixed(2)} 美元。`,
    ...(approved.length === 0
      ? []
      : ["", "## 人核准過的驗收測試", "", ...approved.map((file) => `- \`${file}\``)]),
    ...(state.evidence.length === 0
      ? []
      : ["", "## QA 關留下的截圖", "", ...state.evidence.map((file) => `- \`${file}\``)]),
    ...(issue === null ? [] : ["", `Closes #${String(issue)}`]),
    "",
  ].join("\n");
}

/** 任務停止時留在 issue 上的說明。 */
export function stopComment(state: TaskState): string {
  const failure = state.lastFailure?.trim() ?? "";
  return [
    `編排器在任務 \`${state.id}\` 停下來了，需要人處理。`,
    "",
    `**原因**：${state.stopReason ?? "（沒有記錄）"}`,
    "",
    attemptTable(state),
    ...(failure === "" ? [] : ["", "**最後一次的失敗訊息**", "", "```", failure.split("\n").slice(-30).join("\n"), "```"]),
    "",
    `處理後在本機執行 \`pnpm task ${state.id} --resume\`。`,
    "",
  ].join("\n");
}
