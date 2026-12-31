import path from "node:path";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import type { HookCallback, PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { ROOT } from "./lib.ts";
import { isWritable } from "./pipeline.ts";
import type { Deps, PipelineConfig } from "./pipeline.ts";

// 開一個全新的對話跑一關。每次都是新的 session，不接續先前的對話。
//
// 隔離：settingSources 設為空陣列，不從磁碟載入任何設定。實測設成 ["project"] 時，
// 家目錄的 ~/.claude/CLAUDE.md 會被當成上層目錄的專案設定載入。專案規則改由編排器放進提示。
//
// 權限：沒有 Bash。agent 只能讀檔、在可寫範圍內寫檔、呼叫 run_gate。

const BUILT_IN_TOOLS = ["Read", "Edit", "Write", "Grep", "Glob"];
const GATE_TOOL = "mcp__harness__run_gate";

export function createSessionRunner(config: PipelineConfig, runChecks: Deps["runChecks"]): Deps["runSession"] {
  return async ({ checks, writable, except, prompt }) => {
    let gateCalls = 0;
    let deniedWrites = 0;

    // 每一次寫入都先經過這裡；不在這一關的可寫範圍內就拒絕。
    const guard: HookCallback = (input) => {
      const { tool_input: toolInput, hook_event_name: hookEventName } = input as PreToolUseHookInput;
      const filePath = (toolInput as { file_path?: unknown }).file_path;
      const relative = typeof filePath === "string" ? path.relative(ROOT, path.resolve(ROOT, filePath)) : "";
      const allowed = relative !== "" && isWritable(relative, writable, except);
      if (!allowed) {
        deniedWrites += 1;
      }
      return Promise.resolve({
        hookSpecificOutput: {
          hookEventName,
          permissionDecision: allowed ? "allow" : "deny",
          permissionDecisionReason: allowed
            ? "在這一關的可寫範圍內"
            : `不在這一關的可寫範圍內。可寫：${writable.join("、")}；不可寫：${except.join("、") || "（無）"}`,
        },
      });
    };

    const gateTool = tool(
      "run_gate",
      "執行這一關的全部檢查並回傳結果。回傳 GATE PASS 才算通過；失敗時回傳失敗的檢查名稱與訊息。",
      {},
      async () => {
        gateCalls += 1;
        const outcome = await runChecks(checks);
        const text = outcome.failedCheck === null ? "GATE PASS" : `FAIL ${outcome.failedCheck}\n${outcome.detail}`;
        return { content: [{ type: "text", text }] };
      },
    );

    const abortController = new AbortController();
    const timer = setTimeout(() => {
      abortController.abort();
    }, config.limits.sessionMinutes * 60_000);

    let costUsd = 0;
    let turns = 0;
    let error: string | null = "對話沒有回傳結果";
    try {
      const messages = query({
        prompt,
        options: {
          cwd: ROOT,
          abortController,
          model: config.model,
          settingSources: [],
          systemPrompt: { type: "preset", preset: "claude_code" },
          tools: BUILT_IN_TOOLS,
          allowedTools: ["Read", "Grep", "Glob", GATE_TOOL],
          mcpServers: { harness: createSdkMcpServer({ name: "harness", version: "1.0.0", tools: [gateTool] }) },
          hooks: { PreToolUse: [{ matcher: "Write|Edit", hooks: [guard] }] },
          permissionMode: "dontAsk",
          maxTurns: config.limits.sessionTurns,
          maxBudgetUsd: config.limits.sessionBudgetUsd,
        },
      });
      for await (const message of messages) {
        if (message.type === "result") {
          costUsd = message.total_cost_usd;
          turns = message.num_turns;
          error = message.is_error ? `對話以錯誤結束：${message.subtype}` : null;
        }
      }
    } catch (cause) {
      error = abortController.signal.aborted
        ? `對話超過 ${String(config.limits.sessionMinutes)} 分鐘，已中止`
        : `對話發生錯誤：${cause instanceof Error ? cause.message : String(cause)}`;
    } finally {
      clearTimeout(timer);
    }
    return { costUsd, turns, gateCalls, deniedWrites, error };
  };
}
