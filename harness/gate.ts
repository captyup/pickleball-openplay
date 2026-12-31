import { globSync, rmSync } from "node:fs";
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

/** 既有的單元測試（不含驗收測試）仍然通過。 */
function unit(): Result {
  return sh(bin("vitest"), ["run", "--exclude", "**/acceptance/**"]);
}

/**
 * 驗收測試在實作前必須是失敗的：有驗收測試，而且執行結果不是全部通過。
 * 失敗的原因對不對（斷言失敗還是 import 不到）程式分不出來，由人在核准時判斷。
 */
function acceptanceRed(): Result {
  const files = ACCEPTANCE_TESTS.flatMap((pattern) => globSync(pattern, { cwd: ROOT }));
  if (files.length === 0) {
    return { ok: false, detail: `沒有驗收測試。請放在 ${ACCEPTANCE_TESTS.join(" 或 ")}` };
  }
  const run = sh(bin("vitest"), ["run", ...files]);
  if (run.ok) {
    return { ok: false, detail: "驗收測試在實作之前就全部通過了。它們必須先失敗，才證明真的在驗證還沒做的東西。" };
  }
  return { ok: true, detail: "" };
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
};

// 只給特定關卡用的檢查，不在預設的完整檢查裡；用 --only 指名才會跑。
const STATION_CHECKS: Record<string, () => Result | Promise<Result>> = {
  unit,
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
