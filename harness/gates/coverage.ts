import { productionFiles, readCoverage, thresholds } from "../lib.ts";
import type { FileCoverage, Result } from "../lib.ts";

interface Tally {
  covered: number;
  total: number;
}

function add(tally: Tally, hits: number[]): void {
  tally.total += hits.length;
  tally.covered += hits.filter((hit) => hit > 0).length;
}

function percent(tally: Tally): number {
  return tally.total === 0 ? 100 : (tally.covered / tally.total) * 100;
}

function uncoveredSummary(file: string, data: FileCoverage): string | null {
  const missing = [
    ["敘述", Object.values(data.s)],
    ["函式", Object.values(data.f)],
    ["分支", Object.values(data.b).flat()],
  ] as const;
  const parts = missing
    .map(([label, hits]) => [label, hits.filter((hit) => hit === 0).length] as const)
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label} ${String(count)}`);
  return parts.length === 0 ? null : `  ${file}：未覆蓋 ${parts.join("、")}`;
}

/** 依 harness/config/thresholds.json 檢查各 package 的覆蓋率。
 * 哪些檔案算進覆蓋率由 vitest.config.ts 的 coverage.include 決定，該檔受 ruler 保護。 */
export function coverage(): Result {
  const report = readCoverage();
  const problems: string[] = [];

  for (const [packageDir, limits] of Object.entries(thresholds())) {
    if (limits.coverage === undefined) {
      continue;
    }
    const tallies = {
      statements: { covered: 0, total: 0 },
      branches: { covered: 0, total: 0 },
      functions: { covered: 0, total: 0 },
    };
    const details: string[] = [];
    for (const file of productionFiles(packageDir)) {
      const data = report.get(file);
      if (data === undefined) {
        continue; // 沒有可執行敘述的檔案（例如只有 re-export）不會出現在報告裡
      }
      add(tallies.statements, Object.values(data.s));
      add(tallies.functions, Object.values(data.f));
      add(tallies.branches, Object.values(data.b).flat());
      const summary = uncoveredSummary(file, data);
      if (summary !== null) {
        details.push(summary);
      }
    }
    for (const kind of ["statements", "branches", "functions"] as const) {
      const actual = percent(tallies[kind]);
      if (actual < limits.coverage[kind]) {
        problems.push(`${packageDir} ${kind} 覆蓋率 ${actual.toFixed(2)}%，門檻 ${String(limits.coverage[kind])}%`);
      }
    }
    if (problems.length > 0) {
      problems.push(...details);
    }
  }

  return { ok: problems.length === 0, detail: problems.join("\n") };
}
