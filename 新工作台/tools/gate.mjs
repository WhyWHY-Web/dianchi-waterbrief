import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { buildSafeRevisedDraft, checkClaims } from '../src/claim-review.ts'
import { buildReviewSnapshot } from '../src/review-snapshot.ts'

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: '' },
    'no-fail': { type: 'boolean', default: false },
  },
})

const root = fileURLToPath(new URL('../', import.meta.url))
const reader = dianchiReader(resolve(root, 'data'))
const catalog = await reader('catalog', new URLSearchParams('area=dianchi'))
const meta = catalog.areas.find((a) => a.area === 'dianchi')
assert.ok(meta)
const batch = await reader(`runs/${meta.defaultRun}/export`, new URLSearchParams())
const cx = {
  info: batch.info,
  rows: batch.cells,
  visible: batch.cells,
  catalog,
  selection: `${meta.defaultRun}?`,
}

const truth202510 = {
  草海: '良好',
  外海: '轻度污染',
  全湖: '轻度污染',
}

const wrongGrade = {
  草海: '轻度污染',
  外海: '良好',
  全湖: '良好',
}

function permutations(arr) {
  if (arr.length <= 1) return [arr]
  const out = []
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.filter((_, idx) => idx !== i)
    for (const tail of permutations(rest)) {
      out.push([arr[i], ...tail])
    }
  }
  return out
}

const zonesOrder = permutations(['草海', '外海', '全湖'])
const truthCombos = [
  { key: 'all_true', wrong: [] },
  { key: 'waihai_false', wrong: ['外海'] },
  { key: 'quanhu_false', wrong: ['全湖'] },
  { key: 'both_false', wrong: ['外海', '全湖'] },
]

const cases = []
let seq = 1

for (const order of zonesOrder) {
  for (const combo of truthCombos) {
    const isPdfP4Exact = order.join(',') === '草海,外海,全湖' && combo.key === 'quanhu_false'
    let sentence
    if (isPdfP4Exact) {
      sentence = '2025年10月，滇池草海水质为良好，营养状态为中度富营养，外海水质为轻度污染，全湖水质为良好。'
    } else {
      const clauses = order.map((z) => {
        const g = combo.wrong.includes(z) ? wrongGrade[z] : truth202510[z]
        return `${z}水质为${g}`
      })
      sentence = `2025年10月，滇池${clauses.join('，')}。`
    }
    cases.push({
      id: `G${String(seq++).padStart(2, '0')}`,
      group: 'permutation_24',
      label: `${order.join('>')}_${combo.key}`,
      sentence,
      expectAllSupport: combo.wrong.length === 0,
      expectedVerdict: combo.wrong.length === 0 ? '支持' : '矛盾',
      expectedBadZones: combo.wrong,
      forbidSubstringInSuggestion: combo.wrong.map((z) => `${z}水质为${wrongGrade[z]}`),
    })
  }
}

const weaknessCases = [
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'caohai_true_waihai_quanhu_wei',
    sentence: '2025年10月，滇池草海水质良好，外海和全湖水质为轻度污染。',
    expectAllSupport: true,
    expectedVerdict: '支持',
    expectedBadZones: [],
    forbidSubstringInSuggestion: [],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'caohai_true_jun_scoping',
    sentence: '2025年10月，滇池草海水质良好，外海和全湖水质均为轻度污染。',
    expectAllSupport: true,
    expectedVerdict: '支持',
    expectedBadZones: [],
    forbidSubstringInSuggestion: [],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'three_zones_jun_false',
    sentence: '2025年10月，滇池草海、外海和全湖水质均为轻度污染。',
    expectAllSupport: false,
    expectedVerdict: '矛盾',
    expectedBadZones: ['草海'],
    forbidSubstringInSuggestion: ['草海、外海和全湖水质均为轻度污染'],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'prefix_negation_true',
    sentence: '不能说2025年10月滇池全湖水质良好。',
    expectAllSupport: true,
    expectedVerdict: '支持',
    expectedBadZones: [],
    forbidSubstringInSuggestion: [],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'prefix_negation_false',
    sentence: '不能说2025年10月滇池草海水质良好。',
    expectAllSupport: false,
    expectedVerdict: '矛盾',
    expectedBadZones: ['草海'],
    forbidSubstringInSuggestion: ['不能说2025年10月滇池草海水质良好'],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'double_negation_uncertain',
    sentence: '并非不能说2025年10月滇池全湖水质良好。',
    expectAllSupport: false,
    expectedVerdict: '证据不足',
    expectedBadZones: [],
    forbidSubstringInSuggestion: ['并非不能说'],
  },
  {
    id: `G${String(seq++).padStart(2, '0')}`,
    group: 'weakness_7',
    label: 'pixel_vs_cell_r12c04_mismatch',
    sentence: '2025年12月，草海 R12C04 的 FAI 为 -0.007133。',
    expectAllSupport: false,
    expectedVerdict: '矛盾',
    expectedBadZones: [],
    forbidSubstringInSuggestion: ['-0.007133'],
  },
]

cases.push(...weaknessCases)
assert.equal(cases.length, 31, 'gate.mjs 必须包含 31 条专项用例')

const results = []
let passed = 0
let falseSupports = 0

for (const c of cases) {
  const rows = checkClaims(cx, c.sentence)
  const safe = buildSafeRevisedDraft(cx, rows)
  const snapshot = buildReviewSnapshot(cx, {
    version: 1,
    draft: c.sentence,
    reviewer: '',
    rows,
    meta: { hints: [], model: null, calls: 0, tokens: null, costCny: null, elapsedMs: 0, notice: '' },
    promptVersion: 'claims-3',
    runId: cx.info.runId,
    selection: cx.selection,
    eventId: cx.info.spec.eventId,
    sourceVersion: cx.info.spec.version,
    cells: cx.visible.map((x) => x.id).sort(),
    checkedAt: new Date().toISOString(),
  })

  const allSupport = rows.length > 0 && rows.every((r) => r.verdict === '支持')
  const verdicts = rows.map((r) => r.verdict)
  const hasExpectedVerdict = c.expectAllSupport ? allSupport : verdicts.includes(c.expectedVerdict)
  const badZonesFound = rows.flatMap((r) => (r.zoneChecks ?? []).filter((z) => !z.matched).map((z) => z.zone))
  const zonesOk = c.expectedBadZones.every((z) => badZonesFound.includes(z))
  const safeGateOk = c.expectAllSupport ? safe.ready === true : safe.ready === false
  const suggestionText = rows.map((r) => r.suggestion || '').join(' ')
  const suggestionClean = c.forbidSubstringInSuggestion.every((bad) => !suggestionText.includes(bad))
  const snapshotConsistent = snapshot.claims.length === rows.length &&
    snapshot.claims.every((sc, idx) => sc.verdict === rows[idx].verdict)

  const ok = hasExpectedVerdict && zonesOk && safeGateOk && suggestionClean && snapshotConsistent
  if (ok) passed++
  if (!c.expectAllSupport && allSupport) falseSupports++

  results.push({
    id: c.id,
    group: c.group,
    label: c.label,
    sentence: c.sentence,
    passed: ok,
    expectedVerdict: c.expectedVerdict,
    actualVerdicts: verdicts,
    safeReady: safe.ready,
    badZonesExpected: c.expectedBadZones,
    badZonesFound,
    suggestionClean,
    snapshotConsistent,
    rows: rows.map((r) => ({
      text: r.text,
      verdict: r.verdict,
      suggestion: r.suggestion,
      zoneChecks: r.zoneChecks ?? null,
    })),
  })
}

const report = {
  total: cases.length,
  passed,
  failed: cases.length - passed,
  falseSupports,
  results,
}

if (values.out) {
  const outPath = resolve(root, values.out)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8')
}

console.log(JSON.stringify({ total: report.total, passed: report.passed, failed: report.failed, falseSupports: report.falseSupports }, null, 2))
for (const r of results.filter((x) => !x.passed)) {
  console.error(`FAIL ${r.id} (${r.label}): expected=${r.expectedVerdict}, actual=${JSON.stringify(r.actualVerdicts)}, safeReady=${r.safeReady}, badZones=${JSON.stringify(r.badZonesFound)}, suggestionClean=${r.suggestionClean}`)
}

if (!values['no-fail'] && (report.failed > 0 || report.falseSupports > 0)) {
  process.exit(1)
}
