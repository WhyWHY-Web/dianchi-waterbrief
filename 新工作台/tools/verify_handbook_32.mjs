import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { lakeFixture } from './verify_agent_dianchi.mjs'
import { canIssue, checkClaims, initialClaims } from '../src/claim-review.ts'
import { evaluateHandbook32 } from '../src/handbook-catalog.ts'
import { auditEditionsDrift, localPlan, lockBrief } from '../src/brief-editions.ts'
import { fieldColumns, fieldPreview } from '../server/field-core.ts'
import { lakeAnswer } from '../server/agent-study.ts'
import { findLakeReport, formatSixCellReport } from '../src/lake-reports.ts'
import { readFile } from 'node:fs/promises'

const lake = lakeFixture()

// 1. Six-cell MEE monthly reports (G05-G08)
const r2501 = findLakeReport('2025-01')
const r2510 = findLakeReport('2025-10')
const r2608 = findLakeReport('2026-08')
const r2610 = findLakeReport('2026-10')
assert.ok(r2501 && r2510 && r2608 && r2610, 'G05-G08 4 期六格月报必须全部存在')
assert.equal(r2501.tnRating?.草海, '劣Ⅴ类')
assert.equal(r2510.trophicByZone?.草海, '中度富营养')
assert.equal(r2608.conditions.草海, '轻度污染')
assert.equal(r2608.trophicByZone?.外海, '中度富营养')
assert.equal(r2610.conditions.全湖, '中度污染')
assert.equal(r2610.conditions.草海, '轻度污染')
assert.equal(r2610.tnRating?.omittedInSection, true)
assert.match(formatSixCellReport(r2610), /本段未列/)

// 2. Full 32-case public practice & regression evaluation (T01-T32)
const summary = evaluateHandbook32(lake)
assert.equal(summary.total, 32)
for (const row of summary.rows) {
  assert.equal(row.verdictMatch, true, `${row.item.id} (${row.item.category}) 期望 ${row.item.expectedVerdict}，实际 ${row.actualVerdict} · ${row.item.sentence}`)
  assert.equal(row.citationHit, true, `${row.item.id} 缺失出处 ${row.item.expectedCitations.join('/')}`)
  assert.equal(row.suggestionSafe, true, `${row.item.id} 改写建议二次校验未通过: ${row.suggestionText}`)
}
assert.equal(summary.passedCount, 32)
assert.equal(summary.criticalMissRate, 0, '关键错误漏检率必须为 0%')
assert.equal(summary.falsePositiveRate, 0, '正确事实误拦率必须为 0%')
assert.equal(summary.evidenceLocateRate, 1, '证据定位成功率必须为 100%')
assert.equal(summary.unsupportedAddRate, 0, '无据新增率必须为 0%')

// 3. T07 待核源 conflict suspend & canIssue gate
const t07Sentence = 'Sentinel-2单星月覆盖率为42.36%。'
const t07Rows = checkClaims(lake, t07Sentence)
assert.equal(t07Rows.length, 1)
assert.equal(t07Rows[0].verdict, '待核源')
assert.equal(t07Rows[0].handbook?.conflictPassages?.length, 2)
assert.equal(t07Rows[0].suggestion, '')
const baseState = initialClaims(lake)
const now = new Date().toISOString()
const blockedState = {
  ...baseState,
  draft: t07Sentence,
  checkedAt: now,
  rows: [{ ...t07Rows[0], decision: '保留原句', reason: '尝试强行放行', reviewer: '测试', decidedAt: now }],
}
assert.equal(canIssue(lake, blockedState), false, '待核源句未经修改不得签发')

// 4. T03 rewrite round-trip & P02 3-trigger benchmark pass canIssue()
const t03Sentence = '2023年滇池全年平均水华面积同比增加87.0%。'
const t03Rows = checkClaims(lake, t03Sentence)
assert.equal(t03Rows[0].verdict, '矛盾')
assert.ok(t03Rows[0].suggestion.includes('11.4%'))
const acceptedT03 = {
  ...baseState,
  draft: t03Sentence,
  checkedAt: now,
  rows: [{ ...t03Rows[0], decision: '接受建议', reason: '已核对 D28 正文第 500 页', reviewer: '测试', decidedAt: now }],
}
assert.equal(canIssue(lake, acceptedT03), true, 'T03 采纳最小改写后应可通过签发检查')

const p02Sentence = '本月，滇池全湖水华明显加重。'
const p02Rows = checkClaims(lake, p02Sentence)
assert.ok(p02Rows.length >= 1)
assert.equal(p02Rows[0].verdict, '证据不足')
assert.equal(p02Rows[0].handbook?.ruleId, 'P02')
assert.deepEqual(p02Rows[0].handbook?.triggerWords, ['本月', '全湖', '明显加重'])
assert.equal(p02Rows[0].handbook?.missingEvidence.length, 3)
assert.ok(p02Rows[0].suggestion.includes('北岸样区'))
const acceptedP02 = {
  ...baseState,
  draft: p02Sentence,
  checkedAt: now,
  rows: p02Rows.map((r) => ({ ...r, decision: r.suggestion ? '接受建议' : '驳回', reason: '已按手册 p.2 限定日期、北岸样区并删去未证实变化', reviewer: '测试', decidedAt: now })),
}
assert.equal(canIssue(lake, acceptedP02), true, 'P02 采纳退回局部描述改写后应可通过签发检查')

// 5. Edition drift audit
const lock = lockBrief(lake)
const drift = auditEditionsDrift(lock, localPlan(lock))
assert.equal(drift.passed, true, '默认一数三稿必须通过签发前一致性质检')
const brokenLock = structuredClone(lock)
brokenLock.sources[0].versions.office[0] = '营养状态就是水华等级，且缺测记为 0。'
const badDrift = auditEditionsDrift(brokenLock, localPlan(brokenLock))
assert.equal(badDrift.passed, false, '一数三稿漂移质检必须拦截越界混淆与缺测填零')

// 6. Field 4-state measurement status + below detection limit validation (backwards-compatible with 14 cols)
const extHeader = [...fieldColumns, 'measurement_status', 'detection_limit'].join(',') + '\n'
const d = '2025-10-01T10:00:00+08:00'
const okBelowDl = extHeader + ['sensor', 'DC-03', '盘龙江', d, '102.681', '24.965', '', '', '', '', 'tp', '', 'mg/L', '实验室检测单', 'below_dl', '0.01'].join(',')
const dlRes = fieldPreview(okBelowDl)
assert.equal(dlRes.errors.length, 0)
assert.equal(dlRes.records[0].measurementStatus, 'below_dl')
assert.equal(dlRes.records[0].detectionLimit, 0.01)
assert.equal(dlRes.records[0].value, null)

const zeroBelowDl = extHeader + ['sensor', 'DC-03', '盘龙江', d, '102.681', '24.965', '', '', '', '', 'tp', '0', 'mg/L', '实验室检测单', 'below_dl', '0.01'].join(',')
assert.equal(fieldPreview(zeroBelowDl).errors.length, 1, 'below_dl 填 0 必须被拦截')
const missingDl = extHeader + ['sensor', 'DC-03', '盘龙江', d, '102.681', '24.965', '', '', '', '', 'tp', '', 'mg/L', '实验室检测单', 'below_dl', ''].join(',')
assert.equal(fieldPreview(missingDl).errors.length, 1, 'below_dl 缺少检出限必须被拦截')
const zeroUnmeasured = extHeader + ['sensor', 'DC-03', '盘龙江', d, '102.681', '24.965', '', '', '', '', 'tp', '0', 'mg/L', '实验室检测单', 'unmeasured', ''].join(',')
assert.equal(fieldPreview(zeroUnmeasured).errors.length, 1, 'unmeasured 填 0 必须被拦截')

const codAndBod = extHeader + [
  ['sensor', 'DC-03', '盘龙江', d, '102.681', '24.965', '', '', '', '', 'cod', '18.5', 'mg/L', '外业水样', 'measured', ''].join(','),
  ['sensor', 'DC-03', '盘龙江', '2025-10-02T10:00:00+08:00', '102.681', '24.965', '', '', '', '', 'bod5', '4.2', 'mg/L', '外业水样', 'measured', ''].join(','),
].join('\n')
const codRes = fieldPreview(codAndBod)
assert.equal(codRes.errors.length, 0, '独立保留的 cod 与 bod5 应通过校验')
assert.equal(codRes.records[0].variable, 'cod')
assert.equal(codRes.records[1].variable, 'bod5')

// 7. Upgraded Study Assistant Q&A on handbook standards/open datasets
const wq = JSON.parse(await readFile(fileURLToPath(new URL('../data/dianchi-water-quality.json', import.meta.url)), 'utf8'))
const q1 = await lakeAnswer('DB5301/T 56-2021 现在还能作为签发依据吗？', {}, { readWaterQuality: async () => wq })
assert.match(q1?.answer ?? '', /2026 年 3 月 1 日废止/)
const q2 = await lakeAnswer('X02 22站高频水质表有没有叶绿素a？', {}, { readWaterQuality: async () => wq })
assert.match(q2?.answer ?? '', /不含叶绿素 a 与藻密度/)
const q3 = await lakeAnswer('2026年10月六格月报情况？', {}, { readWaterQuality: async () => wq })
assert.match(q3?.answer ?? '', /草海 轻度污染/)

console.log('verify_handbook_32 通过: 32/32 全对 (漏检 0%, 误拦 0%, 定位 100%, 无据新增 0%), 待核源/一数三稿质检/现场四态/证据助手全部通过。')
