import { rmSync } from "node:fs";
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

function selected(): string[] {
  const flag = process.argv.indexOf("--only");
  const names = flag === -1 ? Object.keys(CHECKS) : (process.argv[flag + 1] ?? "").split(",");
  const unknown = names.filter((name) => !(name in CHECKS));
  if (unknown.length > 0) {
    throw new Error(`沒有這項檢查：${unknown.join(", ")}。可用的有：${Object.keys(CHECKS).join(", ")}`);
  }
  return names;
}

for (const name of selected()) {
  const check = CHECKS[name];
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
