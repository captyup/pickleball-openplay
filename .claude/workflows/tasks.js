export const meta = {
  name: 'tasks',
  description: '平行跑多個 harness 任務，每個任務一組、每個開對話的關卡一格進度',
  whenToUse: '想同時跑多個 pnpm task，並在 app 裡看到每一關的進度時。args 是任務清單：數字代表 issue 號碼，字串代表任務編號。',
}

// 這個腳本只是外殼：負責平行展開與顯示進度。
// 每一格對應編排器的一次 --step 呼叫：最多一關開對話，後面不用開對話就通過的關卡會併在同一格裡。
// 通過與否、可寫路徑、重試與預算上限，全部由 harness/orchestrator.ts 這支普通程式判定；
// 這裡的 agent 只負責執行一行指令並把結果行原樣帶回來。任務的真實狀態以狀態檔為準。

const RESULT = {
  type: 'object',
  properties: {
    found: { type: 'boolean', description: '輸出裡有沒有以 STEP_RESULT 開頭的那一行' },
    status: { type: 'string', description: 'STEP_RESULT 的 status；找不到那一行時填 unknown' },
    station: { type: 'string', description: 'STEP_RESULT 的 station；沒有就填空字串' },
    next: { type: 'string', description: 'STEP_RESULT 的 next；是 null 就填空字串' },
    costUsd: { type: 'number' },
    stopReason: { type: 'string', description: 'STEP_RESULT 的 stopReason；是 null 就填空字串' },
    tail: { type: 'string', description: '指令輸出的最後 15 行，原樣貼上' },
  },
  required: ['found', 'status', 'station', 'next', 'costUsd', 'stopReason', 'tail'],
}

// 一個任務最多的關卡數遠小於這個數字；只是防止回報出錯時無限迴圈。
const MAX_STEPS = 8

function command(task) {
  const target = typeof task === 'number' || /^\d+$/.test(String(task)) ? `--issue ${String(task)}` : String(task)
  return `node harness/orchestrator.ts ${target} --worktree --step`
}

function name(task) {
  return typeof task === 'number' || /^\d+$/.test(String(task)) ? `issue-${String(task)}` : String(task)
}

function prompt(task) {
  return [
    '你是一個信使，唯一的工作是執行一行指令並回報它印出的結果。',
    '',
    '在 repo 根目錄用 Bash 執行下面這一行，timeout 設為 600000 毫秒，只執行一次：',
    '',
    `    ${command(task)}`,
    '',
    '指令結束後，在輸出裡找以 `STEP_RESULT ` 開頭的那一行，把後面 JSON 的欄位原樣填進回報。',
    '找不到那一行時，found 填 false、status 填 unknown。',
    '',
    '不可以做的事：',
    '- 不修改任何檔案，不執行其他指令。',
    '- 指令失敗或結束碼不是 0 時，不重試、不嘗試修正，照實回報。',
    '- 不加 --approve、--resume 或任何其他參數。',
  ].join('\n')
}

async function runTask(task) {
  const id = name(task)
  let station = '第 1 關'
  for (let step = 1; step <= MAX_STEPS; step += 1) {
    const result = await agent(prompt(task), {
      label: `${id}：${station}`,
      phase: id,
      schema: RESULT,
      model: 'haiku',
      effort: 'low',
    })
    if (result === null || !result.found) {
      log(`${id}：拿不到結果行，停止追蹤。用 pnpm task:status 查看實際狀態。`)
      return { task: id, status: 'unknown', tail: result === null ? '' : result.tail }
    }
    if (result.status !== 'running') {
      log(`${id}：${result.status}${result.stopReason === '' ? '' : `（${result.stopReason}）`}`)
      return { task: id, status: result.status, costUsd: result.costUsd, stopReason: result.stopReason }
    }
    station = result.next === '' ? `第 ${String(step + 1)} 關` : result.next
  }
  log(`${id}：超過 ${String(MAX_STEPS)} 次呼叫仍未結束，停止追蹤。`)
  return { task: id, status: 'unknown' }
}

const tasks = Array.isArray(args) ? args : args === undefined ? [] : [args]
if (tasks.length === 0) {
  return '沒有任務。args 請傳任務清單，例如 [12, 13] 或 ["waiting-list"]。'
}
// 每個任務一條獨立的鏈，彼此之間沒有依賴。
return await pipeline(tasks, runTask)
