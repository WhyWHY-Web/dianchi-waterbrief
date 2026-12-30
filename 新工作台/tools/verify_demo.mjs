import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { canIssue, checkClaims } from '../src/claim-review.ts'
import { demoMeetingState, isDemoLedger, PUBLIC_DEMO_DRAFT } from '../src/demo-seed.ts'
import { H03_AI_REPLAY, H03_DEMO_SENTENCE } from '../src/ai-demo-replay.ts'
import { lockBrief } from '../src/brief-editions.ts'
import { ruleSpans } from '../src/brief-language.ts'
import { ready, validateState } from '../src/meeting-state.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = resolve(root, '..')
const reader = dianchiReader(resolve(root, 'data'))
const catalog = await reader('catalog', new URLSearchParams('area=dianchi'))
const dianchiMeta = catalog.areas.find((a) => a.area === 'dianchi')
assert.ok(dianchiMeta, '缺少滇池默认批次目录')

const runId = dianchiMeta.defaultRun
const batch = await reader(`runs/${runId}/export`, new URLSearchParams())
const cx = {
  info: batch.info,
  rows: batch.cells,
  visible: batch.cells,
  catalog,
  selection: `${runId}?`,
}

const rawRows = checkClaims(cx, PUBLIC_DEMO_DRAFT)
assert.equal(rawRows.length, 4, '示例简报应拆分为 4 句')
assert.ok(rawRows.every((r) => r.verdict !== '支持'), '示例 4 句应全部检出风险')

const meeting = demoMeetingState(cx)
validateState(cx, meeting)
assert.equal(isDemoLedger(meeting.ledger), true, '示例台账标记应生效')
assert.equal(canIssue(cx, meeting.claims), true, '示例审稿 canIssue 必须为 true')
assert.equal(ready(cx, meeting), true, '示例会审 ready 必须为 true')

const firstRef = rawRows[0].refs[0]
assert.ok(firstRef, '第 1 句必须包含逐期格网引用')
const firstCell = batch.cells.find((c) => c.id === firstRef.cell)
const firstFrame = batch.info.frames[firstRef.frame]
assert.ok(firstCell && firstFrame, '首条引用必须对应真实格网与观测月份')

const h03Rows = checkClaims(cx, H03_DEMO_SENTENCE)
const lock = lockBrief(cx)
const h03RuleRisks = ruleSpans(h03Rows, !!lock.checklist.length)
assert.equal(h03RuleRisks.length, 0, 'H03 示例在本地审校规则（ruleSpans）中应检出 0 项风险')
const holdout = JSON.parse(await readFile(resolve(root, 'src', 'data', 'editorial-holdout-eval.json'), 'utf8'))
const h03Record = holdout.cases.find((c) => c.id === 'H03')
assert.ok(h03Record, '缺少 H03 Holdout 回放源记录')
assert.equal(holdout.model, H03_AI_REPLAY.model)
assert.equal(h03Record.protocolProposed.outside.length, 0)
assert.deepEqual(
  H03_AI_REPLAY.risks.map((r) => ({ code: r.code, quote: r.quote })),
  h03Record.protocolProposed.risks
)
assert.equal(H03_AI_REPLAY.rewrite, h03Record.protocolProposed.rewrite)

const lines = [
  '=== 滇池水华简报核查台 · 可复现演示核验（verify:demo） ===',
  `批次 ID: ${runId}`,
  `样本规模: ${batch.cells.length} 格 × ${batch.info.frames.length} 月 (${batch.cells.length * batch.info.frames.length} 个格期)`,
  `待审示例原文: ${PUBLIC_DEMO_DRAFT}`,
  '--- 逐句核查结果 ---',
  ...rawRows.map(
    (r, idx) =>
      `${idx + 1}. [${r.verdict}] ${r.text} -> 建议：${r.suggestion}（逐期引用 ${r.refs.length} 条）`
  ),
  `第 1 句动态引用数: ${rawRows[0].refs.length} 条`,
  `首条证据定位: 格号 ${firstRef.cell} | 月份 ${firstFrame.start.slice(0, 7)} (${firstFrame.start}..${firstFrame.end}) | FAI 原值 ${firstCell.level[firstRef.frame] ?? '缺测'}`,
  `canIssue(cx, demoClaims): ${canIssue(cx, meeting.claims)}`,
  `ready(cx, demoMeeting): ${ready(cx, meeting)}`,
  `示例台账已复核: ${meeting.ledger.tasks.filter((t) => t.stage === '通过').length} 条通过 / ${meeting.ledger.tasks.filter((t) => t.stage === '待复核').length} 条待复核（总任务 ${meeting.ledger.tasks.length} 格）`,
  '--- H03 AI 补充示例回放核验 ---',
  `H03 原句: ${H03_DEMO_SENTENCE}`,
  `本地规则风险: 0 项 (${h03Rows.length} 个片段均未触及硬规则)`,
  `真实模型回放 (${H03_AI_REPLAY.model} · ${H03_AI_REPLAY.recordedAt} · 非实时): ${H03_AI_REPLAY.risks.map((r) => `${r.label}「${r.quote}」`).join('；')} | 数字越界 ${H03_AI_REPLAY.outsideCount} 处`,
]

const reportText = lines.join('\n') + '\n'
console.log(reportText)

const outPath = resolve(repoRoot, 'docs', 'demo-output.txt')
await mkdir(dirname(outPath), { recursive: true })
await writeFile(outPath, reportText, 'utf8')
console.log('Saved output to:', outPath)
