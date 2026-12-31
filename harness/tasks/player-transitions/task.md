# 選手狀態轉換

級別：中

主辦人在看板上的每個操作，都會改變一批選手的狀態。把這些轉換寫成 `packages/core` 的純函式。

## 要做的事

在 `packages/core/src/` 新增一個檔案，提供一個函式 `applyTransition(players, transition)`，並從 `index.ts` 匯出函式與相關型別。

- 輸入：目前所有選手的陣列（型別沿用 `priority.ts` 的 `Player`），以及一個描述操作的物件。
- 輸出：新的選手陣列。不可以修改傳入的陣列或物件。沒被操作到的選手原樣保留，順序不變。

操作有五種，用物件的 `type` 欄位區分：

| type | 帶的資料 | 對象必須是 | 結果 |
|---|---|---|---|
| `reserve` | `playerIds` | waiting | 變成 reserved |
| `release` | `playerIds` | reserved | 變回 waiting，`waitingSince` 不變 |
| `start` | `playerIds` | reserved | 變成 playing |
| `finish` | `playerIds`、`now` | playing | 變回 waiting，`gamesPlayed` 加 1，`waitingSince` 設為 `now` |
| `away` | `playerIds` | waiting | 變成 away |

錯誤處理：

- `playerIds` 裡有不存在的 ID 時丟出錯誤，訊息要包含那個 ID。
- 有選手不在該操作要求的狀態時丟出錯誤，訊息要包含那個選手的 ID 與他目前的狀態。
- 丟出錯誤時不能有任何選手被改到。

## 不要做的事

- 不處理「休息後回來」，那已經有 `returnFromAway`。
- 不處理一次操作的人數限制（例如一定要 4 人），那是呼叫端的責任。
- 不改動既有的函式與型別。
