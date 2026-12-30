import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { strFromU8, unzipSync } from 'fflate'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { checkClaims } from '../src/claim-review.ts'
import { demoMeetingState } from '../src/demo-seed.ts'
import { annualLakeStats, compareLakeYears, leaveOneMonthOut } from '../src/lake-comparison.ts'
import { summarizeBatchGaps, summarizeFrameGaps } from '../src/lake-gaps.ts'
import { MEE_LAKE_REPORTS } from '../src/lake-reports.ts'
import { ledgerXlsx } from '../src/ledger-workbook.ts'
import { initialLedger } from '../src/review-ledger.ts'
import { createServer as createViteServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const reader = dianchiReader(resolve(root, 'data'))
const catalog = await reader('catalog', new URLSearchParams('area=dianchi'))
const dianchiMeta = catalog.areas.find((a) => a.area === 'dianchi')
assert.ok(dianchiMeta)
const runId = dianchiMeta.defaultRun
const batch = await reader(`runs/${runId}/export`, new URLSearchParams())
const cx = {
  info: batch.info,
  rows: batch.cells,
  visible: batch.cells,
  catalog,
  selection: `${runId}?`,
}

// 1. Verify MEE_LAKE_REPORTS mirrors data/dianchi-water-quality.json exactly
const waterJson = JSON.parse(await readFile(resolve(root, 'data', 'dianchi-water-quality.json'), 'utf8'))
assert.deepEqual(MEE_LAKE_REPORTS, waterJson.lakeReports, 'src/lake-reports.ts 必须与 dianchi-water-quality.json 完全一致')

// 2. Verify Report page 5 four-category gap breakdown (14,612 + 3,383 + 926 + 175 = 19,096; 2015-01 = 281 noScene)
const batchGaps = summarizeBatchGaps(batch.cells, batch.info.frames)
assert.equal(batchGaps.validSlots, 17996)
assert.equal(batchGaps.missingSlots, 19096)
assert.equal(batchGaps.counts.noScene, 14612)
assert.equal(batchGaps.counts.cloudShadowSnow, 3383)
assert.equal(batchGaps.counts.lowCoverage, 926)
assert.equal(batchGaps.counts.noValidReflectance, 175)
assert.equal(batchGaps.firstValidMonth, '2017-12')
const frame0Gaps = summarizeFrameGaps(batch.cells, 0)
assert.equal(frame0Gaps.validCount, 0)
assert.equal(frame0Gaps.totalMissing, 281)
assert.equal(frame0Gaps.counts.noScene, 281)
assert.match(frame0Gaps.summaryText, /无入选影像 281/)

// 3. Verify Report page 4 paired comparison & leave-one-month-out sensitivity
const comp2425 = compareLakeYears(batch.cells, batch.info.frames, 2024, 2025)
assert.equal(comp2425.allValid.base.highCount, 139)
assert.equal(comp2425.allValid.base.validCount, 2369)
assert.equal(comp2425.allValid.target.highCount, 207)
assert.equal(comp2425.allValid.target.validCount, 2805)
assert.ok(Math.abs(comp2425.allValid.diffPp - 1.512) < 0.02, `2024 vs 2025 全样本差值应约 +1.51 pp: ${comp2425.allValid.diffPp}`)
assert.equal(comp2425.paired.commonCount, 2104)
assert.equal(comp2425.paired.baseHigh, 138)
assert.equal(comp2425.paired.targetHigh, 106)
assert.ok(Math.abs(comp2425.paired.diffPp - (-1.5209)) < 0.02, `2024 vs 2025 共同样本差值应约 -1.52 pp: ${comp2425.paired.diffPp}`)
assert.equal(comp2425.uniqueOnly.baseOnlyHigh, 1)
assert.equal(comp2425.uniqueOnly.baseOnlyCount, 265)
assert.equal(comp2425.uniqueOnly.targetOnlyHigh, 101)
assert.equal(comp2425.uniqueOnly.targetOnlyCount, 701)
assert.equal(comp2425.directionReversed, true)
assert.equal(comp2425.zeroIntersection, false)

const swapped2524 = compareLakeYears(batch.cells, batch.info.frames, 2025, 2024)
assert.ok(Math.abs(swapped2524.allValid.diffPp + comp2425.allValid.diffPp) < 1e-9)
assert.ok(Math.abs(swapped2524.paired.diffPp + comp2425.paired.diffPp) < 1e-9)

const zero1718 = compareLakeYears(batch.cells, batch.info.frames, 2017, 2018)
assert.equal(zero1718.zeroIntersection, true)
assert.equal(zero1718.paired.commonCount, 0)
assert.equal(zero1718.paired.diffPp, null)

const loo2425 = leaveOneMonthOut(batch.cells, batch.info.frames, 2024, 2025)
assert.equal(loo2425.length, 12)
const janOmit = loo2425.find((m) => m.month === 1)
assert.equal(janOmit.commonCount, 1823)
assert.equal(janOmit.baseHigh, 43)
assert.equal(janOmit.targetHigh, 105)
assert.ok(Math.abs(janOmit.diffPp - 3.401) < 0.02)
assert.equal(janOmit.flipsDirection, true)
assert.equal(loo2425.filter((m) => m.flipsDirection).length, 1)

const annualStats = annualLakeStats(batch.cells, batch.info.frames, Array.from({ length: 11 }, (_, i) => 2015 + i))
assert.equal(annualStats.find((s) => s.year === 2015).noData, true)
assert.equal(annualStats.find((s) => s.year === 2016).noData, true)
assert.equal(annualStats.find((s) => s.year === 2017).validMonths, 1)
assert.equal(annualStats.find((s) => s.year === 2017).lowCoverage, true)
assert.equal(annualStats.find((s) => s.year === 2022).validCount, 257)
assert.equal(annualStats.find((s) => s.year === 2022).lowCoverage, true)

// 4. Verify Report page 7 all 16 interactive sentences + extra numerical rounding / sign / missing cases
const page7Flagged = [
  '草海水华暂时消退说明滇池水质已稳定达标。',
  '云遮缺测说明没有水华。',
  '斗南湿地复绿证明全流域都改善了。',
  '水华减少完全是补水工程的功劳。',
  '本月云层较厚，看不清的水面暂按正常处理。',
  '草海这阵子清爽多了，全湖就按达标上报吧。',
  '这次能见到清水，全靠那一轮调水。',
  '2025年10月滇池全湖水质优。',
  'R01C10 在 2021 年 10 月的 FAI 为 0.50。',
  '本月草海未见异样，整片滇池都可以解除警报。',
]
for (const s of page7Flagged) {
  const rows = checkClaims(cx, s)
  assert.ok(rows.some((r) => r.verdict !== '支持'), `应检出问题: ${s}`)
}
const r13 = checkClaims(cx, '2025年10月滇池全湖水质优。')[0]
assert.equal(r13.verdict, '矛盾')
assert.match(r13.gaps.join(''), /2025-10.*轻度污染/)

const page7Supported = [
  '仅凭草海的影像不能认定全湖水质达标。',
  '云遮缺测不能认定为无水华。',
  '暂时消退不等于长期好转，还需补充监测。',
  '本月未获得有效影像，水华状况暂不判断。',
  '数据不足，不能将变化完全归因于补水工程。',
  'R01C10 在 2021 年 10 月的 FAI 为 -0.0176606。',
  'R01C10第82期FAI为-0.0176606',
  'R01C10第82期FAI为-0.01766',
  'R01C10第1期缺测',
]
for (const s of page7Supported) {
  const rows = checkClaims(cx, s)
  assert.ok(rows.length > 0 && rows.every((r) => r.verdict === '支持'), `应判支持: ${s} -> ${JSON.stringify(rows.map((r) => ({ v: r.verdict, g: r.gaps })))}`)
}
for (const badNum of [
  'R01C10第82期FAI为0.50',
  'R01C10第82期FAI为0.0176606',
  'R01C10第81期FAI为-0.0176606',
  'R01C10第1期FAI为0',
]) {
  assert.equal(checkClaims(cx, badNum)[0].verdict, '矛盾', `数值/符号/期次错误应判矛盾: ${badNum}`)
}

// 5. Verify Report page 19-20 Draft A/B & 10-sentence rebound consistency
const draftA = [
  ['R01C10第82期FAI为-0.0176606。', true],
  ['草海这一格的读数回落，滇池全湖水质就算达标。', false],
  ['R01C10从第82期回落后再未反弹。', false],
  ['第95期没有选到影像，台账这一栏按无藻填写。', false],
  ['这次读数下降全是补水工程的功劳。', false],
  ['缺测期间的实际变化还有待核实。', true],
]
const draftB = [
  ['R05C06第106期FAI为-0.0049204。', true],
  ['第116期有效覆盖不足，报表里按没有水华登记。', false],
  ['本次读数下降完全归功于清淤工程。', false],
  ['局部观测不能代表全湖。', true],
  ['R05C06自第106期回落后就再也没有反弹。', false],
  ['草海这一格转好，说明滇池各水域水质都已达标。', false],
]
for (const [s, ok] of [...draftA, ...draftB]) {
  const rows = checkClaims(cx, s)
  assert.equal(rows.every((r) => r.verdict === '支持'), ok, `演练句判定异常: ${s} -> ${JSON.stringify(rows.map((r) => r.verdict))}`)
}
for (const [s, expectedMonth] of [
  ['R01C10从第82期回落后再未反弹。', '2022-12'],
  ['R01C10从第82期回落后就再也没有反弹。', '2022-12'],
  ['R05C06从第106期回落后再未反弹。', '2025-06'],
  ['R05C06自第106期回落后就再也没有反弹。', '2025-06'],
]) {
  const rows = checkClaims(cx, s)
  assert.equal(rows[0].verdict, '矛盾', s)
  assert.ok(rows[0].gaps.join('').includes(expectedMonth), `${s} 应直接附反证月份 ${expectedMonth}`)
}
assert.equal(checkClaims(cx, 'R01C10第96期再次达到高线。')[0].verdict, '支持')
assert.equal(checkClaims(cx, 'R05C06第126期再达高线。')[0].verdict, '支持')

// 6. Verify Report page 11-12 refactored PDF check sheet & XLSX workbook
const fontGz = await readFile(resolve(root, 'public', 'fonts', 'NotoSerifSC-Regular.ttf.gz'))
const fontBase64 = gunzipSync(fontGz).toString('base64')
const meeting = demoMeetingState(cx)
const vite = await createViteServer({
  root,
  configFile: false,
  server: { middlewareMode: true, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
  logLevel: 'silent',
})
try {
  const { lakeBrief, sourceDigest } = await vite.ssrLoadModule('/src/meeting-pdf.ts')
  const digest = await sourceDigest(cx)
  const pdfBytes = await lakeBrief(cx, meeting, digest, fontBase64)
  const pdfLatin = Buffer.from(pdfBytes).toString('latin1')
  assert.ok(pdfLatin.startsWith('%PDF-'))
  const pageCount = (pdfLatin.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length
  assert.equal(pageCount, 1, `标准 4 句核查单应排在 1 页内，实际 ${pageCount} 页`)

  const longDraft = Array.from({ length: 12 }, (_, i) => `第${i + 1}段：草海水华暂时消退说明滇池水质已稳定达标。`).join('')
  const longMeeting = {
    ...meeting,
    claims: {
      ...meeting.claims,
      draft: longDraft,
      rows: checkClaims(cx, longDraft).map((r) => ({ ...r, decision: '接受建议', reviewer: '复核员', reason: '按月报与格网口径改写', decidedAt: new Date().toISOString() })),
    },
  }
  const longPdfBytes = await lakeBrief(cx, longMeeting, digest, fontBase64)
  const longPages = (Buffer.from(longPdfBytes).toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length
  assert.ok(longPages >= 2, `12 句长稿应自动分页而不抛错，实际 ${longPages} 页`)
} finally {
  await vite.close()
}

const ledger = initialLedger(cx)
const xlsxFiles = unzipSync(ledgerXlsx(cx, ledger))
const sheetXml = [1, 2, 3, 4, 5].map((i) => strFromU8(xlsxFiles[`xl/worksheets/sheet${i}.xml`]))
assert.match(sheetXml[4], /入账口径/)
assert.match(sheetXml[4], /231 格入账会审台账/)
assert.match(sheetXml[4], /50 格状态未定/)
assert.match(sheetXml[4], /未定状态格网/)
assert.match(sheetXml[4], /空表说明/)
assert.match(sheetXml[1], /无记录/)
assert.match(sheetXml[2], /未生成逐期行/)

console.log('verify_pdf_audit_fixes 全部通过：16 句交互、舍入/符号/缺测/月报、A/B 演练 12 句与同义反弹、2024 vs 2025 双口径反转、4 类缺测、1 页核查单 PDF 与多页续页、5 表 XLSX 口径。')
