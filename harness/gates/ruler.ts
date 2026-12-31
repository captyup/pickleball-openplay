import { createHash } from "node:crypto";
import { existsSync, globSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readJson, ROOT } from "../lib.ts";
import type { Result } from "../lib.ts";

// 保護那把尺：受保護的檔案（檢查腳本、門檻、工具設定）一旦與鎖檔的雜湊值不符就失敗。
// 鎖檔只能由人執行 `pnpm ruler:lock` 更新。

const LOCK = "harness/ruler.lock.json";

interface ProtectedPaths {
  protected: string[];
  exclude: string[];
}

type Lock = Record<string, string>;

function currentHashes(): Lock {
  const config = readJson("harness/config/protected-paths.json") as ProtectedPaths;
  const files = config.protected
    .flatMap((pattern) => globSync(pattern, { cwd: ROOT }))
    .filter((file) => statSync(path.join(ROOT, file)).isFile())
    .filter((file) => !config.exclude.some((pattern) => path.matchesGlob(file, pattern)));
  const lock: Lock = {};
  for (const file of [...new Set(files)].sort()) {
    lock[file] = createHash("sha256").update(readFileSync(path.join(ROOT, file))).digest("hex");
  }
  return lock;
}

export function ruler(): Result {
  if (!existsSync(path.join(ROOT, LOCK))) {
    return { ok: false, detail: `找不到 ${LOCK}。請由人執行 pnpm ruler:lock。` };
  }
  const locked = readJson(LOCK) as Lock;
  const current = currentHashes();
  const problems = [
    ...Object.keys(current)
      .filter((file) => !(file in locked))
      .map((file) => `新增：${file}`),
    ...Object.keys(locked)
      .filter((file) => !(file in current))
      .map((file) => `刪除：${file}`),
    ...Object.keys(current)
      .filter((file) => file in locked && locked[file] !== current[file])
      .map((file) => `修改：${file}`),
  ];
  return {
    ok: problems.length === 0,
    detail: problems.length === 0 ? "" : `受保護的檔案與鎖檔不符：\n${problems.join("\n")}`,
  };
}

if (import.meta.main && process.argv.includes("--write")) {
  const lock = currentHashes();
  writeFileSync(path.join(ROOT, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`已鎖定 ${String(Object.keys(lock).length)} 個受保護的檔案。`);
}
