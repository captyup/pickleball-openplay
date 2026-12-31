# 看板摘要

來源：#13

級別：中

公開看板要顯示每個狀態有幾個人，以及每個人打過幾場。把這份摘要寫成 `packages/core` 的純函式。

## 要做的事

在 `packages/core/src/` 新增一個檔案，提供函式 `boardSummary(players)`，並從 `index.ts` 匯出函式與回傳型別。

- 輸入：目前所有選手的陣列（型別沿用 `priority.ts` 的 `Player`）。
- 不可以修改傳入的陣列或物件。

回傳 `{ counts, players }`：

1. `counts` 是每個狀態的人數：`{ waiting, reserved, playing, away }`。沒有人的狀態是 0。
2. `players` 是每位選手的 `{ id, status, gamesPlayed }`，順序與輸入相同。
3. `gamesPlayed` 是實際打過的場數，不包含 `priorityOffset`。回傳的物件不可以帶有 `priorityOffset` 或 `waitingSince`。

沒有任何選手時，`counts` 全部是 0，`players` 是空陣列。

## 不要做的事

- 不排序，等待名單的順序已經有 `waitingList`。
- 不改動既有的函式與型別。
