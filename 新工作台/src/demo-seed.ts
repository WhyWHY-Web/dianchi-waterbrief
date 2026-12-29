import { claimPromptVersion } from '../server/claim-analysis.ts'
import { lakeLimits } from '../server/claim-analysis.ts'
import { PUBLIC_DEMO_DRAFT, rulesOnly } from './claim-state.ts'
import { canIssue, checkClaims, type ClaimRow, type ClaimState } from './claim-review.ts'
import { initialLedger, reviseTask, type LedgerState } from './review-ledger.ts'
import type { Context } from './recovery-data.ts'
import type { MeetingState } from './meeting-state.ts'

export { PUBLIC_DEMO_DRAFT }
export const DEMO_OWNER = '演示经办'
export const DEMO_REVIEWER = '演示复核'
export const DEMO_SIGNER = '演示负责人'
export const DEMO_RECIPIENT = '演示接收人'
export const DEMO_TIME = '2026-12-29T00:00:00.000Z'

const fallbackByRisk = [
  lakeLimits.quality + '。',
  lakeLimits.missing + '。',
  lakeLimits.scope + '。',
  lakeLimits.cause + '。',
]

export function demoClaimState(cx: Context): ClaimState {
  const checkedRows = checkClaims(cx, PUBLIC_DEMO_DRAFT)
  const rows: ClaimRow[] = checkedRows.map((row, index) => {
    const suggestionOk =
      Boolean(row.suggestion) && checkClaims(cx, row.suggestion).every((part) => part.verdict === '支持')
    if (suggestionOk) {
      return {
        ...row,
        decision: '接受建议',
        reason: '示例：已核对逐期格网读数与缺测记录，按证据口径采纳改写建议。',
        reviewer: DEMO_REVIEWER,
        decidedAt: DEMO_TIME,
      }
    }
    return {
      ...row,
      decision: '修改',
      replacement: fallbackByRisk[index] ?? lakeLimits.scope + '。',
      reason: '示例：已核对逐期格网读数与缺测记录，按证据边界改写。',
      reviewer: DEMO_REVIEWER,
      decidedAt: DEMO_TIME,
    }
  })

  const state: ClaimState = {
    runId: cx.info.runId,
    selection: cx.selection,
    eventId: cx.info.spec.eventId,
    sourceVersion: cx.info.spec.version,
    cells: cx.visible.map((c) => c.id).sort(),
    promptVersion: claimPromptVersion,
    version: 2,
    reviewer: DEMO_REVIEWER,
    draft: PUBLIC_DEMO_DRAFT,
    checkedAt: DEMO_TIME,
    meta: rulesOnly,
    rows,
  }

  if (!canIssue(cx, state)) {
    state.rows = state.rows.map((row, index) => ({
      ...row,
      decision: '修改',
      replacement: fallbackByRisk[index] ?? lakeLimits.scope + '。',
    }))
  }
  return state
}

export function demoLedgerState(cx: Context): LedgerState {
  let ledger = initialLedger(cx)
  const targets = ledger.tasks.slice(0, 4)
  for (const [idx, task] of targets.entries()) {
    const checks = task.checks.map((c) => ({
      ...c,
      result: '查无可用资料' as const,
      reason: '示例：云遮缺测保留为空，不作推算。',
    }))
    const submitted = reviseTask(
      ledger,
      {
        ...task,
        owner: DEMO_OWNER,
        due: '2026-12-30',
        source: '示例：Sentinel-2 L2A 逐期格网与缺测记录',
        note: '示例：已核对原始影像与缺测记录。',
        checks,
      },
      '提交'
    )
    if (idx < 3) {
      const pendingTask = submitted.tasks.find((t) => t.key === task.key)!
      ledger = reviseTask(submitted, pendingTask, '通过', DEMO_REVIEWER, '示例：已核对原始影像与缺测记录。')
    } else {
      ledger = submitted
    }
  }
  return ledger
}

export function isDemoLedger(ledger: LedgerState): boolean {
  if (ledger.tasks.length < 4) return false
  return ledger.tasks.slice(0, 3).every(
    (t) =>
      t.stage === '通过' &&
      t.owner === DEMO_OWNER &&
      t.decisions.some((d) => d.reviewer === DEMO_REVIEWER && d.verdict === '通过')
  )
}

export function isDemoClaims(claims: ClaimState): boolean {
  return claims.draft === PUBLIC_DEMO_DRAFT && claims.rows.some((r) => r.reviewer === DEMO_REVIEWER)
}

export function demoMeetingState(cx: Context): MeetingState {
  return {
    revision: 1,
    ledger: demoLedgerState(cx),
    claims: demoClaimState(cx),
    signer: DEMO_SIGNER,
    recipient: DEMO_RECIPIENT,
    issued: '',
  }
}
