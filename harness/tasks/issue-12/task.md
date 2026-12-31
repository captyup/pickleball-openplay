# 整組重抽

來源：#12

級別：中

主辦人抽出 4 人後、按 Play 之前，可以整組重抽。把這個規則寫成 `packages/core` 的純函式。

## 要做的事

在 `packages/core/src/` 新增一個檔案，提供函式 `redrawGroup(players, playerIds, random)`，並從 `index.ts` 匯出函式與回傳型別。

- 輸入：目前所有選手的陣列（型別沿用 `priority.ts` 的 `Player`）、目前保留中的那一組選手 ID、亂數來源（型別沿用 `selection.ts` 的 `Random`）。
- 不可以修改傳入的陣列或物件。

規則：

1. `playerIds` 裡每個人都必須是 `reserved` 狀態。ID 不存在或狀態不對時丟出錯誤，訊息要包含那個 ID。
2. 新的一組從 `waiting` 狀態的選手裡挑 `COURT_SIZE` 人，排序規則與 `selectNext` 相同。
3. 原本那一組的人不能出現在新的一組裡。
4. 人數足夠時，回傳 `{ ok: true, playerIds, players }`。`playerIds` 是新的一組；`players` 是新的陣列：原本那一組變回 `waiting`（`waitingSince` 不變），新的一組變成 `reserved`，其他人原樣保留、順序不變。
5. 其他等待中的人不足 `COURT_SIZE` 時，回傳 `{ ok: false, shortBy }`（還差幾人），不改變任何人的狀態。

## 不要做的事

- 不處理只換一人，那已經有 `replaceOne`。
- 不改動既有的函式與型別。
