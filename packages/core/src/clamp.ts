// 樣板函式：只用來證明每一道檢查真的會擋。第一個產品任務開始時刪除。
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
