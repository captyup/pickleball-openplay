# 只換掉保留中的其中一人

來源：#9

級別：中

主辦人抽出 4 人後、按 Play 之前，可以只換掉其中一人。把這個規則寫成 `packages/core` 的純函式。

## 要做的事

在 `packages/core/src/` 新增一個檔案，提供函式 `replaceOne(players, playerId, random)`，並從 `index.ts` 匯出函式與回傳型別。

- 輸入：目前所有選手的陣列（型別沿用 `priority.ts` 的 `Player`）、要被換掉的選手 ID、亂數來源（型別沿用 `selection.ts` 的 `Random`）。
- 不可以修改傳入的陣列或物件。

規則：

1. 被換掉的人必須是 `reserved` 狀態。ID 不存在或狀態不對時丟出錯誤，訊息要包含那個 ID。
2. 遞補的人從 `waiting` 狀態的選手裡挑，排序規則與 `selectNext` 相同：抽籤場次少的優先；相同時等待最久的優先；仍相同時用亂數決定。
3. 被換掉的人本身不能是這一次的遞補人選。
4. 有人可以遞補時，回傳 `{ ok: true, replacementId, players }`。`players` 是新的陣列：被換掉的人變回 `waiting`（`waitingSince` 不變），遞補的人變成 `reserved`，其他人原樣保留、順序不變。
5. 沒有人可以遞補時，回傳 `{ ok: false }`，不改變任何人的狀態。

## 不要做的事

- 不處理整組重抽。
- 不檢查被換掉的人屬於哪個場地；core 目前沒有場地的概念。
- 不改動既有的函式與型別。
