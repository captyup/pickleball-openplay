import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./lib.ts";
import { initialState } from "./pipeline.ts";
import type { TaskState } from "./pipeline.ts";
import { statusReport } from "./report.ts";

// 用法：node harness/status.ts [--all]
//
// 列出每個任務跑到哪一關。預設只列還沒完成的；加 --all 連完成的一起列。
// 同一個任務在主目錄與 worktree 都有狀態檔時，以 worktree 的為準（那裡才是它實際在跑的地方）。

const showAll = process.argv.includes("--all");

function load(base: string, where: string): { where: string; state: TaskState }[] {
  return globSync("harness/tasks/*/state.json", { cwd: base })
    .sort()
    .map((file) => {
      const saved = JSON.parse(readFileSync(path.join(base, file), "utf8")) as Partial<TaskState> & { id: string };
      // 早期的狀態檔沒有 pipeline 欄位；補上空的，讓舊任務也列得出來。
      return { where, state: { ...initialState(saved.id, []), ...saved } };
    });
}

const worktrees = existsSync(path.join(ROOT, ".worktrees"))
  ? globSync("*", { cwd: path.join(ROOT, ".worktrees") }).sort()
  : [];
// 每個 worktree 是從某個時間點的分支開出來的，裡面也會有別的任務的舊狀態檔；只看它自己的那個任務。
const inWorktrees = worktrees.flatMap((name) =>
  load(path.join(ROOT, ".worktrees", name), `.worktrees/${name}`).filter(({ state }) => state.id === name),
);
const taken = new Set(inWorktrees.map(({ state }) => state.id));
const entries = [...load(ROOT, "主目錄").filter(({ state }) => !taken.has(state.id)), ...inWorktrees];

console.log(statusReport(showAll ? entries : entries.filter(({ state }) => state.status !== "done")));
