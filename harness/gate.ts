import { spawnSync } from "node:child_process";
import { globSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { coverage } from "./gates/coverage.ts";
import { complexity, crap } from "./gates/crap.ts";
import { escape } from "./gates/escape.ts";
import { mutation } from "./gates/mutation.ts";
import { ruler } from "./gates/ruler.ts";
import { bin, ROOT, sh } from "./lib.ts";
import type { Result } from "./lib.ts";

// 所有確定性檢查的單一入口。本機與 CI 都跑這支；通過與否只看結束碼。
// 用法：node harness/gate.ts [--only 檢查名稱,檢查名稱]

const TS_PROJECTS = [".", "packages/core", "apps/api", "apps/web", "harness"];

function typecheck(): Result {
  for (const project of TS_PROJECTS) {
    const result = sh(bin("tsc"), ["-p", project]);
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true, detail: "" };
}

function test(): Result {
  rmSync(path.join(ROOT, "coverage"), { recursive: true, force: true });
  return sh(bin("vitest"), ["run", "--coverage"]);
}

const ACCEPTANCE_TESTS = ["packages/*/acceptance/**/*.test.ts", "apps/*/acceptance/**/*.test.ts"];
const E2E_TESTS = ["e2e/**/*.spec.ts"];

function e2eFiles(): string[] {
  return E2E_TESTS.flatMap((pattern) => globSync(pattern, { cwd: ROOT }));
}

/** 找一個目前沒人用的埠號，讓多個任務可以同時跑畫面測試。 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") {
          reject(new Error("拿不到可用的埠號"));
        } else {
          resolve(address.port);
        }
      });
    });
  });
}

/** 畫面測試：把 apps/web 跑起來，用瀏覽器照 e2e/ 的腳本操作。沒有腳本時直接通過。 */
async function e2e(extraArgs: string[] = []): Promise<Result> {
  if (e2eFiles().length === 0) {
    return { ok: true, detail: "" };
  }
  rmSync(path.join(ROOT, "reports/e2e"), { recursive: true, force: true });
  process.env["E2E_PORT"] = String(await freePort());
  return sh(bin("playwright"), ["test", ...extraArgs]);
}

/** 既有的單元測試（不含驗收測試）仍然通過。 */
function unit(): Result {
  return sh(bin("vitest"), ["run", "--exclude", "**/acceptance/**"]);
}

/**
 * 驗收測試與畫面測試在實作前必須是失敗的：至少有一種，而且執行結果不是全部通過。
 * 失敗的原因對不對（斷言失敗還是 import 不到）程式分不出來，由人在核准時判斷。
 */
async function acceptanceRed(): Promise<Result> {
  const files = acceptanceFiles();
  if (files.length === 0 && e2eFiles().length === 0) {
    return { ok: false, detail: `沒有驗收測試。請放在 ${[...ACCEPTANCE_TESTS, ...E2E_TESTS].join(" 或 ")}` };
  }
  // 只要知道「有沒有失敗」，所以畫面測試遇到第一個失敗就停（-x），不必等每個測試各自逾時。
  const red = (files.length > 0 && !sh(bin("vitest"), ["run", ...files]).ok) || !(await e2e(["-x"])).ok;
  if (!red) {
    return { ok: false, detail: "驗收測試在實作之前就全部通過了。它們必須先失敗，才證明真的在驗證還沒做的東西。" };
  }
  return { ok: true, detail: "" };
}

function acceptanceFiles(): string[] {
  return ACCEPTANCE_TESTS.flatMap((pattern) => globSync(pattern, { cwd: ROOT }));
}

// 實作還不存在時，匯入的東西型別解析不出來，這一類規則一定會報錯；等實作完成就會消失。
const UNRESOLVED_TYPE_RULES = /^@typescript-eslint\/no-unsafe-/;

interface LintFile {
  filePath: string;
  messages: { ruleId: string | null; line: number; message: string }[];
}

/**
 * 驗收測試本身的 lint。核准之後沒有任何一關能改驗收測試，
 * 所以跟「實作還不存在」無關的 lint 錯誤必須在規格員這一關就修掉，否則後面會卡死。
 */
function acceptanceLint(): Result {
  const files = [...acceptanceFiles(), ...e2eFiles()];
  if (files.length === 0) {
    return { ok: true, detail: "" };
  }
  const run = spawnSync(bin("eslint"), ["--format", "json", ...files], { cwd: ROOT, encoding: "utf8" });
  let report: LintFile[];
  try {
    report = JSON.parse(run.stdout) as LintFile[];
  } catch {
    return { ok: false, detail: `${run.stdout}${run.stderr}`.trim() };
  }
  const problems = report.flatMap(({ filePath, messages }) =>
    messages
      .filter(({ ruleId }) => ruleId === null || !UNRESOLVED_TYPE_RULES.test(ruleId))
      .map(({ ruleId, line, message }) => `${path.relative(ROOT, filePath)}:${String(line)} ${message}（${ruleId ?? "語法錯誤"}）`),
  );
  return { ok: problems.length === 0, detail: problems.join("\n") };
}

// 順序：便宜的在前；coverage 與 crap 需要 test 產生的覆蓋率報告。
const CHECKS: Record<string, () => Result | Promise<Result>> = {
  ruler,
  escape,
  typecheck,
  lint: () => sh(bin("eslint"), [".", "--max-warnings", "0"]),
  deps: () => sh(bin("depcruise"), ["--config", "harness/config/dependency-cruiser.cjs", "packages", "apps"]),
  complexity,
  test,
  coverage,
  crap,
  mutation,
  e2e: () => e2e(),
};

// 只給特定關卡用的檢查，不在預設的完整檢查裡；用 --only 指名才會跑。
const STATION_CHECKS: Record<string, () => Result | Promise<Result>> = {
  unit,
  "acceptance-lint": acceptanceLint,
  "acceptance-red": acceptanceRed,
};
const ALL_CHECKS = { ...CHECKS, ...STATION_CHECKS };

function selected(): string[] {
  const flag = process.argv.indexOf("--only");
  const names = flag === -1 ? Object.keys(CHECKS) : (process.argv[flag + 1] ?? "").split(",");
  const unknown = names.filter((name) => !(name in ALL_CHECKS));
  if (unknown.length > 0) {
    throw new Error(`沒有這項檢查：${unknown.join(", ")}。可用的有：${Object.keys(ALL_CHECKS).join(", ")}`);
  }
  return names;
}

for (const name of selected()) {
  const check = ALL_CHECKS[name];
  if (check === undefined) {
    continue;
  }
  const result = await check();
  if (!result.ok) {
    console.log(`FAIL ${name}\n${result.detail}`);
    process.exit(1);
  }
  console.log(`PASS ${name}`);
}
console.log("GATE PASS");
