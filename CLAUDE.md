# pickleball-openplay

匹克球 Open Play 看板，同時是一套軟體開發 Harness 的案例。背景與決策見 `HANDOFF.md`。

## 完成的定義

`pnpm gate` 結束碼為 0。除此之外的任何說法都不算通過。

- 只跑部分檢查：`node harness/gate.ts --only typecheck,lint`
- 失敗時讀輸出、修程式、再跑；不要改檢查本身。

## 不可以做的事

- 不改 `harness/`、門檻、工具設定檔（清單在 `harness/config/protected-paths.json`）。
  需要調整時停下來說明原因，由人修改並執行 `pnpm ruler:lock`。
- 不用註解或 API 繞過檢查（skip、only、ignore、disable、`@ts-ignore` 等）。
- 不預先實作 `HANDOFF.md`「以後可能做」的項目。

## 結構

- `packages/core`：純規則。不碰網路、資料庫、Node 內建模組；亂數由外部傳入。門檻最嚴。
- `apps/api`：Hono on Cloudflare Workers。
- `apps/web`：React + Vite。
- `harness/`：檢查腳本與門檻。

## 慣例

- 全部 TypeScript，import 寫完整副檔名（`./x.ts`）。
- 測試放在原始碼旁邊，檔名 `*.test.ts`。
- 說明文字與測試名稱用繁體中文，識別字用英文。
