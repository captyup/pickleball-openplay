# 等待名單

級別：全

公開看板要顯示「誰在等待」。把等待名單的排序寫成 `packages/core` 的純函式。

## 要做的事

在 `packages/core/src/` 新增一個檔案，提供函式 `waitingList(players)`，並從 `index.ts` 匯出。

- 輸入：目前所有選手的陣列（型別沿用 `priority.ts` 的 `Player`）。
- 輸出：只包含 `waiting` 狀態選手的新陣列，元素就是原本的 `Player` 物件。不可以修改傳入的陣列。

排序規則與 `selectNext` 的前兩條相同，名單最前面的人就是最優先被抽到的人：

1. 抽籤場次（`priorityGames`）少的在前。
2. 抽籤場次相同時，`waitingSince` 小（等比較久）的在前。
3. 仍然相同時，維持他們在輸入陣列裡的先後順序。這裡不用亂數，看板每次重新整理順序才不會跳動。

沒有人在等待時回傳空陣列。

## 不要做的事

- 不改動 `selectNext`，也不要讓它改用這個函式。
- 不處理 `reserved`、`playing`、`away` 的選手要怎麼顯示。
- 不改動既有的函式與型別。
