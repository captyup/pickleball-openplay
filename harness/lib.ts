import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");

export interface Result {
  ok: boolean;
  detail: string;
}

export interface PackageThresholds {
  coverage?: { statements: number; branches: number; functions: number };
  crapMax?: number;
  mutation?: boolean;
}

export type Thresholds = Record<string, PackageThresholds>;

const SKIP_DIRS = new Set(["node_modules", "dist", "coverage", "reports", ".stryker-tmp", ".wrangler"]);
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const TEST_FILE = /\.test\.(ts|tsx)$/;

export function bin(name: string): string {
  return path.join(ROOT, "node_modules", ".bin", name);
}

export function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(path.join(ROOT, relativePath), "utf8")) as unknown;
}

export function thresholds(): Thresholds {
  return readJson("harness/config/thresholds.json") as Thresholds;
}

/** 執行外部工具；通過與否只看結束碼。 */
export function sh(command: string, args: string[], cwd: string = ROOT): Result {
  const run = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  const output = `${run.stdout}${run.stderr}`.trim();
  return { ok: run.status === 0, detail: tail(output, 60) };
}

export function tail(text: string, lines: number): string {
  return text.split("\n").slice(-lines).join("\n");
}

/** 遞迴列出目錄下的原始碼檔（相對於 repo 根目錄），略過產出物目錄。 */
export function sourceFiles(relativeDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(child);
        }
      } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
        found.push(child);
      }
    }
  };
  walk(relativeDir);
  return found.sort();
}

/** 某個 package 的 src 下、非測試的原始碼檔。 */
export function productionFiles(packageDir: string): string[] {
  return sourceFiles(path.join(packageDir, "src")).filter((file) => !TEST_FILE.test(file));
}

export interface FileCoverage {
  statementMap: Record<string, { start: Position; end: Position }>;
  s: Record<string, number>;
  f: Record<string, number>;
  b: Record<string, number[]>;
}

export interface Position {
  line: number;
  column: number | null;
}

/** 讀取 Istanbul 的 coverage-final.json，鍵改成相對於 repo 根目錄的路徑。 */
export function readCoverage(): Map<string, FileCoverage> {
  const raw = readJson("coverage/coverage-final.json") as Record<string, FileCoverage>;
  return new Map(Object.entries(raw).map(([file, data]) => [path.relative(ROOT, file), data]));
}
