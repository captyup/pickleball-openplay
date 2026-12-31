import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { issueNumber, issueTaskId, prBody, prTitle, stopComment, taskFromIssue } from "./github.ts";
import { readJson, ROOT } from "./lib.ts";
import { approve, initialState, isWritable, parseGateOutput, parseLevel, runTask } from "./pipeline.ts";
import type { Deps, PipelineConfig, TaskState } from "./pipeline.ts";
import { stepLine } from "./report.ts";
import { createSessionRunner } from "./session.ts";

// 編排器的入口：一支普通程式，不是 LLM。
// 用法：node harness/orchestrator.ts <任務編號> [--resume | --approve] [--local]
//       node harness/orchestrator.ts --issue <號碼> [--resume | --approve] [--local]
//
// 任務需求寫在 harness/tasks/<任務編號>/task.md，裡面要有一行「級別：小」、「級別：中」或「級別：全」。
// 用 --issue 時，需求從 GitHub issue 抓下來，任務編號是 issue-<號碼>。
// 任務完成後會推送分支並開 PR；從 issue 建立的任務停止時會在 issue 上留言。加 --local 則完全不碰 GitHub。
//
// --step：一次呼叫最多讓一關開對話。那一關通過後，後面不用開對話就通過的關卡會接著跑完，
//   遇到下一個需要開對話的關卡（或任務停止、等待核准、完成）就結束，
//   最後印出一行 STEP_RESULT {...}，給外層程式決定要不要再呼叫。
// --worktree：在 .worktrees/<任務編號> 這個獨立的 git worktree 裡跑，多個任務才能同時進行。
//   任務的 PR 合併後，用 git worktree remove .worktrees/<任務編號> 清掉。
// 狀態存在同一個目錄的 state.json；中斷後重跑同一個指令會從狀態檔接續。
// 任務停止（status 為 stopped）後要加 --resume 才會繼續，重試次數重新起算。
// 規格員通過後任務會停在等待核准；人審過驗收測試後加 --approve 繼續，驗收測試從此不能再改。

const execFileAsync = promisify(execFile);

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function changedFiles(): string[] {
  return git("status", "--porcelain", "--untracked-files=all")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(3).split(" -> ").at(-1) ?? "");
}

async function runChecks(checks: string[]): ReturnType<Deps["runChecks"]> {
  const args = ["harness/gate.ts", "--only", checks.join(",")];
  try {
    const { stdout } = await execFileAsync(process.execPath, args, { cwd: ROOT, maxBuffer: 32 * 1024 * 1024 });
    return parseGateOutput(true, stdout);
  } catch (cause) {
    const { stdout, stderr } = cause as { stdout?: string; stderr?: string };
    return parseGateOutput(false, `${stdout ?? ""}${stderr ?? ""}`);
  }
}

function hashAcceptance(patterns: string[]): Record<string, string> {
  const files = patterns
    .flatMap((pattern) => globSync(pattern, { cwd: ROOT }))
    .filter((file) => statSync(path.join(ROOT, file)).isFile())
    .sort();
  return Object.fromEntries(
    files.map((file) => [file, createHash("sha256").update(readFileSync(path.join(ROOT, file))).digest("hex")]),
  );
}

function gh(...args: string[]): string {
  return execFileSync("gh", args, { cwd: ROOT, encoding: "utf8" });
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

const USAGE =
  "用法：node harness/orchestrator.ts <任務編號> [--resume | --approve] [--local] [--step] [--worktree]\n" +
  "      node harness/orchestrator.ts --issue <號碼> [--resume | --approve] [--local] [--step] [--worktree]";

const config = readJson("harness/config/stations.json") as PipelineConfig;
const argv = process.argv.slice(2);
const issueFlag = argv.indexOf("--issue");
const issueArg = issueFlag === -1 ? undefined : argv[issueFlag + 1];
if (issueFlag !== -1 && (issueArg === undefined || !/^\d+$/.test(issueArg))) {
  fail(USAGE);
}
const flags = argv.filter((arg, index) => arg.startsWith("--") && index !== issueFlag);
const taskId = issueArg === undefined ? argv.find((arg) => !arg.startsWith("--")) : issueTaskId(Number(issueArg));
if (taskId === undefined || !/^[\w-]+$/.test(taskId)) {
  fail(USAGE);
}
const local = flags.includes("--local");
const step = flags.includes("--step");

if (flags.includes("--worktree")) {
  // 準備好 worktree 之後，把同一個指令（去掉 --worktree）交給 worktree 裡的那一份編排器執行。
  const dir = path.join(ROOT, ".worktrees", taskId);
  const taskBranch = `task/${taskId}`;
  if (issueArg === undefined && !existsSync(dir) && !existsSync(path.join(ROOT, "harness/tasks", taskId, "task.md"))) {
    fail(`找不到 ${path.join("harness/tasks", taskId, "task.md")}。請先寫下任務需求。`);
  }
  try {
    if (!existsSync(dir)) {
      const exists = git("branch", "--list", taskBranch).trim() !== "";
      git("worktree", "add", "-q", ...(exists ? [dir, taskBranch] : ["-b", taskBranch, dir]));
    }
    // 手寫的任務需求還沒進版控時，帶進 worktree。
    const written = path.join(ROOT, "harness/tasks", taskId, "task.md");
    const target = path.join(dir, "harness/tasks", taskId, "task.md");
    if (existsSync(written) && !existsSync(target)) {
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(written, target);
    }
    if (!existsSync(path.join(dir, "node_modules"))) {
      execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: dir, stdio: "ignore" });
    }
  } catch (cause) {
    fail(`準備 worktree 失敗：\n${message(cause)}`);
  }
  const inner = spawnSync(
    process.execPath,
    [path.join(dir, "harness/orchestrator.ts"), ...argv.filter((arg) => arg !== "--worktree")],
    { cwd: dir, stdio: "inherit" },
  );
  process.exit(inner.status ?? 1);
}
const taskDir = path.join("harness/tasks", taskId);
const taskFile = path.join(ROOT, taskDir, "task.md");
const stateFile = path.join(ROOT, taskDir, "state.json");
if (!existsSync(taskFile) && issueArg !== undefined) {
  // 第一次用這個 issue 開任務：把 issue 抓下來寫成任務需求。之後以這份檔案為準，不再重抓。
  try {
    const raw = JSON.parse(gh("issue", "view", issueArg, "--json", "number,title,body,author")) as {
      number: number;
      title: string;
      body: string;
      author: { login: string };
    };
    const markdown = taskFromIssue({ ...raw, author: raw.author.login }, config.issueAuthors);
    parseLevel(markdown, config.levels);
    mkdirSync(path.dirname(taskFile), { recursive: true });
    writeFileSync(taskFile, markdown);
  } catch (cause) {
    fail(message(cause));
  }
}
if (!existsSync(taskFile)) {
  fail(`找不到 ${path.join(taskDir, "task.md")}。請先寫下任務需求。`);
}

const requirement = readFileSync(taskFile, "utf8");
let state: TaskState;
if (existsSync(stateFile)) {
  state = JSON.parse(readFileSync(stateFile, "utf8")) as TaskState;
} else {
  try {
    state = initialState(taskId, parseLevel(requirement, config.levels));
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : String(cause));
    process.exit(2);
  }
}
if (state.status === "done") {
  console.log(`任務 ${taskId} 已經完成。`);
  if (step) {
    console.log(stepLine(state));
  }
  process.exit(0);
}
if (state.status === "stopped") {
  if (!flags.includes("--resume")) {
    if (step) {
      console.log(stepLine(state));
    }
    console.error(`任務 ${taskId} 先前已停止：${state.stopReason ?? ""}\n處理後加上 --resume 重新啟動。`);
    process.exit(2);
  }
  state = { ...state, countFrom: state.attempts.length };
}
if (state.status === "awaiting-approval") {
  const files = Object.keys(hashAcceptance(config.acceptance));
  if (!flags.includes("--approve")) {
    if (step) {
      console.log(stepLine(state));
    }
    console.error(`任務 ${taskId} 正在等待核准。請審過下列驗收測試，確認後加上 --approve：\n${files.join("\n")}`);
    process.exit(2);
  }
  state = approve(state, hashAcceptance(config.acceptance));
  console.log(`已核准 ${String(files.length)} 個驗收測試檔，之後各關不能再更動它們。`);
}

// 開工前工作目錄必須是乾淨的（任務自己的目錄與失敗紀錄除外），否則分不清哪些改動是 agent 做的。
const dirty = changedFiles().filter((file) => !isWritable(file, config.orchestratorOwned));
if (state.attempts.length === 0 && dirty.length > 0) {
  console.error(`工作目錄有未提交的變更，請先處理：\n${dirty.join("\n")}`);
  process.exit(2);
}

const branch = `task/${taskId}`;
if (git("branch", "--show-current").trim() !== branch) {
  const exists = git("branch", "--list", branch).trim() !== "";
  git("switch", ...(exists ? [branch] : ["-c", branch]));
}

const deps: Deps = {
  runSession: async (input) => {
    console.log(`▶ ${input.station} 第 ${String(input.attempt)} 次嘗試`);
    const outcome = await createSessionRunner(config, runChecks)(input);
    console.log(
      `  對話結束：${String(outcome.turns)} 輪、${outcome.costUsd.toFixed(2)} 美元、` +
        `run_gate ${String(outcome.gateCalls)} 次、被拒寫入 ${String(outcome.deniedWrites)} 次` +
        (outcome.error === null ? "" : `、${outcome.error}`),
    );
    return outcome;
  },
  runChecks: async (checks) => {
    const outcome = await runChecks(checks);
    console.log(outcome.failedCheck === null ? "  檢查通過" : `  檢查失敗：${outcome.failedCheck}`);
    return outcome;
  },
  readContract: (file) => readFileSync(path.join(ROOT, file), "utf8"),
  changedFiles,
  hashAcceptance: () => hashAcceptance(config.acceptance),
  collectEvidence: (id) => {
    // Playwright 每個測試結束時留一張截圖在 reports/e2e/<測試名稱>/；收進任務目錄，跟著 PR 一起給人看。
    const target = path.join("harness/tasks", id, "qa");
    mkdirSync(path.join(ROOT, target), { recursive: true });
    return globSync("reports/e2e/*/test-finished-*.png", { cwd: ROOT })
      .sort()
      .map((shot) => {
        const file = path.join(target, `${path.basename(path.dirname(shot))}.png`);
        copyFileSync(path.join(ROOT, shot), path.join(ROOT, file));
        return file;
      });
  },
  commit: (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  },
  saveState: (next) => {
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, `${JSON.stringify(next, null, 2)}\n`);
  },
  logFailure: (entry) => {
    const file = path.join(ROOT, "harness/failures/log.jsonl");
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  },
  now: () => Date.now(),
};

const task = {
  requirement,
  projectRules: readFileSync(path.join(ROOT, "CLAUDE.md"), "utf8"),
};
const final = await runTask(task, config, state, deps, { step });
if (step) {
  console.log(stepLine(final));
}

const summary = `${String(final.attempts.length)} 次嘗試、${final.costUsd.toFixed(2)} 美元、${String(Math.round(final.elapsedMs / 60_000))} 分鐘`;
if (final.status === "awaiting-approval") {
  const files = Object.keys(hashAcceptance(config.acceptance));
  console.log(`⏸ 任務 ${taskId} 等待核准（${summary}）。請審過下列驗收測試，確認後執行 pnpm task ${taskId} --approve：\n${files.join("\n")}`);
  process.exit(0);
}
if (final.status === "running") {
  console.log(`⏭ 任務 ${taskId} 暫停在下一個需要開對話的關卡（${summary}）：${final.pipeline[final.stationIndex] ?? ""}`);
  process.exit(0);
}
if (final.status === "done") {
  deps.commit(`[${taskId}] 任務完成`);
  console.log(`✔ 任務 ${taskId} 完成（${summary}）。分支：${branch}`);
  if (!local) {
    // 合併永遠由人決定；編排器只開 PR。
    try {
      git("push", "-q", "-u", "origin", branch);
      const url = gh("pr", "create", "--base", "main", "--head", branch, "--title", prTitle(requirement, taskId), "--body", prBody(final));
      console.log(`  已開 PR：${url.trim()}`);
    } catch (cause) {
      console.error(`  任務已完成，但推送或開 PR 失敗，請手動處理：\n${message(cause)}`);
      process.exit(1);
    }
  }
  process.exit(0);
}
console.log(`✖ 任務 ${taskId} 停止（${summary}）：${final.stopReason ?? ""}`);
const issue = issueNumber(taskId);
if (!local && issue !== null) {
  try {
    gh("issue", "comment", String(issue), "--body", stopComment(final));
    console.log(`  已在 issue #${String(issue)} 留言。`);
  } catch (cause) {
    console.error(`  在 issue 留言失敗：\n${message(cause)}`);
  }
}
process.exit(1);
