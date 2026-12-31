import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./lib.ts";

// 驗證那把尺是準的：每一項檢查都故意弄壞一次，確認 gate 真的會失敗在那一項。
// 做法是暫時加入一兩個檔案、跑指定的檢查、再把檔案移除。

interface Case {
  /** 預期失敗的檢查 */
  expect: string;
  /** 要跑的檢查（預期失敗的那項排最後，前面的都要通過） */
  only: string;
  files: Record<string, string>;
}

const SRC = "packages/core/src/__selftest__.ts";
const TEST = "packages/core/src/__selftest__.test.ts";
const ACCEPTANCE = "packages/core/acceptance/__selftest__.test.ts";
const TEST_HEAD = 'import { expect, it } from "vitest";\n';

// 複雜度 7 的函式：六個 if 加一。
const GRADE = [
  "export function grade(score: number): string {",
  '  if (score > 90) return "A";',
  '  if (score > 80) return "B";',
  '  if (score > 70) return "C";',
  '  if (score > 60) return "D";',
  '  if (score > 50) return "E";',
  '  if (score > 40) return "F";',
  '  return "G";',
  "}",
  "",
].join("\n");

const CASES: Case[] = [
  {
    expect: "ruler",
    only: "ruler",
    files: { "harness/config/__selftest__.json": "{}\n" },
  },
  {
    expect: "escape",
    only: "escape",
    files: { [TEST]: `${TEST_HEAD}it.skip("被略過的測試", () => {\n  expect(1).toBe(1);\n});\n` },
  },
  {
    expect: "typecheck",
    only: "typecheck",
    files: { [SRC]: 'export const broken: number = "text";\n' },
  },
  {
    expect: "lint",
    only: "lint",
    files: { [SRC]: "export const loose = (input: unknown): string => input as any;\n" },
  },
  {
    expect: "deps",
    only: "deps",
    files: { [SRC]: 'import { readFileSync } from "node:fs";\n\nexport const read = readFileSync;\n' },
  },
  {
    expect: "test",
    only: "test",
    files: { [TEST]: `${TEST_HEAD}it("會失敗的測試", () => {\n  expect(1).toBe(2);\n});\n` },
  },
  {
    expect: "coverage",
    only: "test,coverage",
    files: { [SRC]: "export function untested(flag: boolean): number {\n  return flag ? 1 : 2;\n}\n" },
  },
  {
    // 畫面測試失敗：對著跑起來的頁面找一個不存在的標題。
    expect: "e2e",
    only: "e2e",
    files: {
      "e2e/__selftest__.spec.ts":
        'import { expect, test } from "@playwright/test";\n\n' +
        'test("找不到的標題", async ({ page }) => {\n' +
        '  await page.goto("/");\n' +
        '  await expect(page.getByRole("heading", { name: "不存在的標題" })).toBeVisible({ timeout: 2000 });\n' +
        "});\n",
    },
  },
  {
    expect: "unit",
    only: "unit",
    files: { [TEST]: `${TEST_HEAD}it("會失敗的測試", () => {\n  expect(1).toBe(2);\n});\n` },
  },
  {
    // 型別解析不出來以外的 lint 錯誤：核准後沒人能改驗收測試，必須在規格員這關擋下。
    expect: "acceptance-lint",
    only: "acceptance-lint",
    files: {
      [ACCEPTANCE]: `${TEST_HEAD}it("有 lint 錯誤的驗收測試", () => {\n  [1].forEach((n) => expect(n).toBe(1));\n});\n`,
    },
  },
  {
    // 驗收測試在實作前就通過，等於沒在驗證任何還沒做的東西。
    expect: "acceptance-red",
    only: "acceptance-red",
    files: { [ACCEPTANCE]: `${TEST_HEAD}it("一開始就通過的驗收測試", () => {\n  expect(1).toBe(1);\n});\n` },
  },
  {
    // 不需要覆蓋率報告：只看複雜度。
    expect: "complexity",
    only: "complexity",
    files: { [SRC]: GRADE },
  },
  {
    // 覆蓋率 100% 但複雜度 7：coverage 會過，crap 要擋下來。
    expect: "crap",
    only: "test,coverage,crap",
    files: {
      [SRC]: GRADE,
      [TEST]: [
        TEST_HEAD,
        'import { grade } from "./__selftest__.ts";',
        "",
        'it("每個等第都走過", () => {',
        '  expect([95, 85, 75, 65, 55, 45, 5].map(grade)).toEqual(["A", "B", "C", "D", "E", "F", "G"]);',
        "});",
        "",
      ].join("\n"),
    },
  },
  {
    // 覆蓋率 100% 但測試沒驗到邊界：`n > 0` 改成 `n >= 0` 的突變體會存活。
    expect: "mutation",
    only: "test,coverage,mutation",
    files: {
      [SRC]: "export function isPositive(n: number): boolean {\n  return n > 0;\n}\n",
      [TEST]: [
        TEST_HEAD,
        'import { isPositive } from "./__selftest__.ts";',
        "",
        'it("只測了離邊界很遠的值", () => {',
        "  expect(isPositive(5)).toBe(true);",
        "  expect(isPositive(-5)).toBe(false);",
        "});",
        "",
      ].join("\n"),
    },
  },
];

function runCase(testCase: Case): string | null {
  const paths = Object.keys(testCase.files).map((file) => path.join(ROOT, file));
  try {
    for (const [file, content] of Object.entries(testCase.files)) {
      mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
      writeFileSync(path.join(ROOT, file), content, { flag: "wx" });
    }
    const run = spawnSync(process.execPath, ["harness/gate.ts", "--only", testCase.only], { cwd: ROOT, encoding: "utf8" });
    const failed = /^FAIL (\S+)$/m.exec(run.stdout)?.[1];
    if (run.status === 0) {
      return "gate 通過了，沒有擋下來";
    }
    if (failed !== testCase.expect) {
      return `失敗在 ${failed ?? "（未知）"}，不是預期的那一項\n${run.stdout}${run.stderr}`;
    }
    return null;
  } finally {
    for (const file of paths) {
      rmSync(file, { force: true });
    }
  }
}

let broken = 0;
for (const testCase of CASES) {
  const problem = runCase(testCase);
  if (problem === null) {
    console.log(`OK   弄壞後 ${testCase.expect} 會失敗`);
  } else {
    broken += 1;
    console.log(`BAD  ${testCase.expect}：${problem}`);
  }
}

if (broken > 0) {
  console.log(`SELFTEST FAIL：${String(broken)} 項檢查擋不住`);
  process.exit(1);
}
console.log("SELFTEST PASS");
