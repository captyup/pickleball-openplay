import { rmSync } from "node:fs";
import path from "node:path";
import { bin, readJson, ROOT, sh, thresholds } from "../lib.ts";
import type { Result } from "../lib.ts";

interface MutationReport {
  files: Record<string, { mutants: { status: string; mutatorName: string; location: { start: { line: number } } }[] }>;
}

// 只有這兩種狀態算「被測試抓到」。Ignored 也算失敗：它代表有人用註解停用了突變體。
const DETECTED = new Set(["Killed", "Timeout"]);
const REPORT = "reports/mutation/mutation.json";

/** 對 thresholds.json 裡標了 mutation 的 package 跑 Stryker；任何沒被抓到的突變體都算失敗。 */
export function mutation(): Result {
  const problems: string[] = [];

  for (const [packageDir, limits] of Object.entries(thresholds())) {
    if (limits.mutation !== true) {
      continue;
    }
    const cwd = path.join(ROOT, packageDir);
    rmSync(path.join(cwd, REPORT), { force: true });
    const config = path.relative(cwd, path.join(ROOT, "harness/config/stryker.core.json"));
    const run = sh(bin("stryker"), ["run", config], cwd);
    if (!run.ok) {
      return { ok: false, detail: run.detail };
    }
    const report = readJson(path.join(packageDir, REPORT)) as MutationReport;
    for (const [file, { mutants }] of Object.entries(report.files)) {
      for (const mutant of mutants) {
        if (!DETECTED.has(mutant.status)) {
          problems.push(
            `${path.join(packageDir, file)}:${String(mutant.location.start.line)} ${mutant.mutatorName}：${mutant.status}`,
          );
        }
      }
    }
  }

  return { ok: problems.length === 0, detail: problems.join("\n") };
}
