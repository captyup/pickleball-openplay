import path from "node:path";
import { ESLint } from "eslint";
import type { Rule } from "eslint";
import tseslint from "typescript-eslint";
import { productionFiles, readCoverage, ROOT, thresholds } from "../lib.ts";
import type { FileCoverage, Result } from "../lib.ts";

// CRAP = 複雜度² ×（1 − 覆蓋率）³ + 複雜度
// 複雜度取自 ESLint 的 complexity 規則；覆蓋率取自 Istanbul 的敘述覆蓋率，逐函式計算。

interface Point {
  line: number;
  column: number; // 0 起算，與 Istanbul 一致
}

interface FunctionRange {
  start: Point;
  end: Point;
}

interface Complexity {
  name: string;
  value: number;
  headEnd: Point;
}

// ESLint 的 complexity 規則只回報函式開頭的位置，所以另用一條規則回報每個函式的完整範圍。
const rangeRule: Rule.RuleModule = {
  create(context) {
    const report = (node: Rule.Node): void => {
      context.report({ node, message: "range" });
    };
    return {
      FunctionDeclaration: report,
      FunctionExpression: report,
      ArrowFunctionExpression: report,
      StaticBlock: report,
      "PropertyDefinition > *.value": report,
    };
  },
};

const eslint = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [
    {
      files: ["**/*.ts", "**/*.tsx"],
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { harness: { rules: { "fn-range": rangeRule } } },
      rules: { complexity: ["error", 0], "harness/fn-range": "error" },
    },
  ],
});

function before(a: Point, b: Point): boolean {
  return a.line < b.line || (a.line === b.line && a.column < b.column);
}

function contains(range: FunctionRange, point: Point): boolean {
  return !before(point, range.start) && !before(range.end, point);
}

function size(range: FunctionRange): number {
  return (range.end.line - range.start.line) * 100_000 + (range.end.column - range.start.column);
}

function innermost(ranges: FunctionRange[], point: Point): FunctionRange | undefined {
  return ranges.filter((range) => contains(range, point)).sort((a, b) => size(a) - size(b))[0];
}

function statementCoverage(range: FunctionRange, ranges: FunctionRange[], data: FileCoverage | undefined): number {
  if (data === undefined) {
    return 0;
  }
  const hits = Object.entries(data.statementMap)
    .filter(([, loc]) => innermost(ranges, { line: loc.start.line, column: loc.start.column ?? 0 }) === range)
    .map(([id]) => data.s[id] ?? 0);
  return hits.length === 0 ? 1 : hits.filter((hit) => hit > 0).length / hits.length;
}

function parse(messages: ESLint.LintResult["messages"]): { ranges: FunctionRange[]; complexities: Complexity[] } {
  const ranges: FunctionRange[] = [];
  const complexities: Complexity[] = [];
  for (const message of messages) {
    const start = { line: message.line, column: message.column - 1 };
    const end = { line: message.endLine ?? message.line, column: (message.endColumn ?? message.column) - 1 };
    if (message.ruleId === "harness/fn-range") {
      ranges.push({ start, end });
    } else if (message.ruleId === "complexity") {
      const match = /^(.*) has a complexity of (\d+)\./.exec(message.message);
      if (match === null) {
        throw new Error(`看不懂 ESLint complexity 的訊息：${message.message}`);
      }
      complexities.push({ name: match[1] ?? "", value: Number(match[2]), headEnd: end });
    } else {
      throw new Error(`第 ${String(message.line)} 行無法解析：${message.message}`);
    }
  }
  return { ranges, complexities };
}

export function crap(): Promise<Result> {
  return evaluate(readCoverage());
}

/**
 * 只看複雜度：等於假設覆蓋率 100% 時的 CRAP。
 * 給清理員那一關用，因為那時候測試還沒補齊，真正的 CRAP 會因為覆蓋率不足而超標。
 */
export function complexity(): Promise<Result> {
  return evaluate(null);
}

async function evaluate(report: Map<string, FileCoverage> | null): Promise<Result> {
  const problems: string[] = [];

  for (const [packageDir, limits] of Object.entries(thresholds())) {
    if (limits.crapMax === undefined) {
      continue;
    }
    const files = productionFiles(packageDir).filter((file) => /\.tsx?$/.test(file));
    for (const result of await eslint.lintFiles(files)) {
      const file = path.relative(ROOT, result.filePath);
      const { ranges, complexities } = parse(result.messages);
      for (const fn of complexities) {
        const range = innermost(ranges, fn.headEnd);
        if (range === undefined) {
          throw new Error(`${file}：找不到 ${fn.name} 的函式範圍`);
        }
        const where = `${file}:${String(range.start.line)} ${fn.name}`;
        if (report === null) {
          if (fn.value > limits.crapMax) {
            problems.push(`${where}：複雜度 ${String(fn.value)}，門檻 ${String(limits.crapMax)}`);
          }
          continue;
        }
        const uncovered = 1 - statementCoverage(range, ranges, report.get(file));
        const score = fn.value ** 2 * uncovered ** 3 + fn.value;
        if (score > limits.crapMax) {
          problems.push(
            `${where}：CRAP ${score.toFixed(1)}` +
              `（複雜度 ${String(fn.value)}、覆蓋率 ${((1 - uncovered) * 100).toFixed(0)}%），門檻 ${String(limits.crapMax)}`,
          );
        }
      }
    }
  }

  return { ok: problems.length === 0, detail: problems.join("\n") };
}
