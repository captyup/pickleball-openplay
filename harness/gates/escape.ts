import { readFileSync } from "node:fs";
import path from "node:path";
import { readJson, ROOT, sourceFiles } from "../lib.ts";
import type { Result } from "../lib.ts";

// 禁止用註解或 API 繞過檢查（停用突變測試、排除覆蓋率、略過測試、停用 lint 或型別檢查）。

interface EscapePatterns {
  scan: string[];
  patterns: { name: string; regex: string }[];
}

export function escape(): Result {
  const config = readJson("harness/config/escape-patterns.json") as EscapePatterns;
  const patterns = config.patterns.map(({ name, regex }) => ({ name, regex: new RegExp(regex) }));
  const problems: string[] = [];

  for (const file of config.scan.flatMap((dir) => sourceFiles(dir))) {
    const lines = readFileSync(path.join(ROOT, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const { name, regex } of patterns) {
        if (regex.test(line)) {
          problems.push(`${file}:${String(index + 1)} ${name}：${line.trim()}`);
        }
      }
    });
  }

  return { ok: problems.length === 0, detail: problems.join("\n") };
}
