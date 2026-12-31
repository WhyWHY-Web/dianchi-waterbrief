import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { checkClaims } from '../src/claim-review.ts'
import { lockBrief } from '../src/brief-editions.ts'
import { ruleSpans } from '../src/brief-language.ts'

const { values } = parseArgs({
  options: {
    split: { type: 'string', default: 'all' },
    'ai-flag': { type: 'string', default: 'off' },
    'enforce-gate': { type: 'boolean', default: false },
  },
})

const root = fileURLToPath(new URL('../', import.meta.url))
const fixturesDir = resolve(root, 'tools/fixtures')

function loadJson(name) {
  return JSON.parse(readFileSync(resolve(fixturesDir, name), 'utf8'))
}

function verifyHoldoutHash(jsonName = 'eval-80-holdout.json', shaName = 'eval-80-holdout.sha256') {
  const raw = readFileSync(resolve(fixturesDir, jsonName))
  const actual = createHash('sha256').update(raw).digest('hex')
  const expectedLine = readFileSync(resolve(fixturesDir, shaName), 'utf8').trim()
  const expected = expectedLine.split(/\s+/)[0]
  assert.equal(actual, expected, `${jsonName} 哈希被修改！expected=${expected} actual=${actual}`)
  return actual
}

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
const lock = lockBrief(cx)

const claimTypeToTag = {
  unit_overclaim: 'quality',
  extent_overclaim: 'scope',
  stable_after_reach: 'continuity',
  complete_recovery: 'continuity',
  relapse: 'continuity',
  gap: 'missing',
  causal: 'cause',
}

function collectTags(rows, hasGaps) {
  const tags = new Set()
  for (const r of rows) {
    for (const code of r.lakeRisks ?? []) tags.add(code)
    const mapped = claimTypeToTag[r.understanding?.claim]
    if (mapped && r.verdict !== '支持') tags.add(mapped)
    if (r.verdict === '矛盾' && r.refs.length > 0 && (r.understanding?.cells?.length || /FAI|NDVI/i.test(r.text))) {
      tags.add('numeric')
    }
  }
  for (const e of ruleSpans(rows, hasGaps)) tags.add(e.code)
  return tags
}

// Lazy mock AI structured parser hook (Phase 2)
let runWithAiMock = null
if (values['ai-flag'] === 'mock') {
  const mod = await import('../src/lake-claim-ai.ts').catch(() => null)
  if (!mod?.mockExtractAndMergeForEval) {
    throw new Error('启用 --ai-flag mock 需要 src/lake-claim-ai.ts 中的 mockExtractAndMergeForEval')
  }
  runWithAiMock = mod.mockExtractAndMergeForEval
}

async function evaluateCases(items, label) {
  let riskTotal = 0
  let safetyViolations = 0
  let riskDetected = 0
  let exactHit = 0
  let controlTotal = 0
  let controlClauseFP = 0
  let controlEditorialFP = 0
  let nonControlClauses = 0
  let genericUnknownClauses = 0

  const byCategory = {}
  const failures = []

  for (const item of items) {
    const rows = runWithAiMock ? await runWithAiMock(cx, item) : checkClaims(cx, item.sentence)
    const cat = item.category || item.group || '未分类'
    byCategory[cat] ??= { total: 0, safetyViolations: 0, detected: 0, exactHit: 0, fp: 0 }
    byCategory[cat].total++

    const hasFlagged = rows.some((r) => r.verdict !== '支持')
    const tags = collectTags(rows, !!lock.checklist.length)
    const editorialCodes = ruleSpans(rows, !!lock.checklist.length).map((r) => r.code)

    if (item.expectRisk) {
      riskTotal++
      if (!hasFlagged) {
        safetyViolations++
        byCategory[cat].safetyViolations++
      } else {
        riskDetected++
        byCategory[cat].detected++
      }

      for (const r of rows) {
        nonControlClauses++
        if (r.verdict === '范围不明' && !r.missingFields?.length && !(r.lakeRisks?.length)) {
          genericUnknownClauses++
        }
      }

      const exp = item.expected ?? []
      const verdictOk = !item.expectedVerdict || rows.some((r) => r.verdict === item.expectedVerdict)
      const tagsOk =
        exp.length === 0
          ? hasFlagged
          : exp.every((code) => tags.has(code))
      const exactOk = verdictOk && tagsOk
      if (exactOk) {
        exactHit++
        byCategory[cat].exactHit++
      } else {
        failures.push({
          id: item.id,
          category: cat,
          sentence: item.sentence,
          expected: exp,
          expectedVerdict: item.expectedVerdict,
          actualVerdicts: rows.map((r) => r.verdict),
          actualTags: [...tags],
        })
      }
    } else {
      controlTotal++
      if (editorialCodes.length > 0) controlEditorialFP++
      const verdictOk = !item.expectedVerdict || rows.every((r) => r.verdict === item.expectedVerdict)
      if (hasFlagged || !verdictOk) {
        controlClauseFP++
        byCategory[cat].fp++
        failures.push({
          id: item.id,
          category: cat,
          type: 'control_fp',
          sentence: item.sentence,
          actualVerdicts: rows.map((r) => ({ text: r.text, verdict: r.verdict, gaps: r.gaps, nextStep: r.nextStep })),
          editorialCodes,
        })
      } else {
        exactHit++
        byCategory[cat].exactHit++
      }
    }
  }

  const totalEvaluatedRisk = riskTotal
  const exactRiskPct = totalEvaluatedRisk ? ((exactHit / (riskTotal + controlTotal)) * 100).toFixed(1) + '%' : 'N/A'
  const tagAccPct = riskTotal ? ((byCategoryRiskHitCount(byCategory, items) / riskTotal) * 100).toFixed(1) + '%' : 'N/A'
  const isMock = values['ai-flag'] === 'mock'
  const summary = {
    split: label,
    aiFlag: values['ai-flag'],
    isMockFixture: isMock,
    totalSentences: items.length,
    safetyViolations,
    detectionRate: riskTotal ? ((riskDetected / riskTotal) * 100).toFixed(1) + '%' : 'N/A',
    riskDetected,
    riskTotal,
    ...(isMock
      ? { mockExactAccuracy: exactRiskPct, mockRiskTagAccuracy: tagAccPct }
      : { ruleExactAccuracy: exactRiskPct, ruleRiskTagAccuracy: tagAccPct }),
    exactRiskAccuracy: exactRiskPct,
    riskOnlyTagAccuracy: tagAccPct,
    controlClauseFP,
    controlTotal,
    controlClauseFPRate: controlTotal ? ((controlClauseFP / controlTotal) * 100).toFixed(1) + '%' : 'N/A',
    controlEditorialFP,
    genericUnknownClauses,
    nonControlClauses,
    genericUnknownShare: nonControlClauses ? ((genericUnknownClauses / nonControlClauses) * 100).toFixed(1) + '%' : '0.0%',
    confusionByCategory: byCategory,
    topFailures: failures.slice(0, 5),
    allFailuresCount: failures.length,
  }
  return summary
}

function byCategoryRiskHitCount(byCategory, items) {
  let hits = 0
  const seen = new Set()
  for (const item of items) {
    if (!item.expectRisk) continue
    const cat = item.category || item.group || '未分类'
    if (seen.has(cat)) continue
    seen.add(cat)
    hits += byCategory[cat].exactHit
  }
  return hits
}

const reports = []
let holdoutSha256 = null
let holdout2Sha256 = null
if (values.split === 'legacy24') {
  const legacy = loadJson('blind-unseen-cases.json')
  reports.push(await evaluateCases(legacy, 'legacy24'))
} else {
  const dev = values.split === 'dev' || values.split === 'all' ? loadJson('eval-80-dev.json') : []
  const holdout1 =
    values.split === 'holdout' || values.split === 'all'
      ? ((holdoutSha256 = verifyHoldoutHash('eval-80-holdout.json', 'eval-80-holdout.sha256')), loadJson('eval-80-holdout.json'))
      : []
  const holdout2 =
    values.split === 'holdout2' || values.split === 'all'
      ? ((holdout2Sha256 = verifyHoldoutHash('eval-80-holdout2.json', 'eval-80-holdout2.sha256')), loadJson('eval-80-holdout2.json'))
      : []
  if (dev.length) reports.push(await evaluateCases(dev, 'dev40'))
  if (holdout1.length) reports.push(await evaluateCases(holdout1, 'holdout1_historical'))
  if (holdout2.length) reports.push(await evaluateCases(holdout2, 'holdout2'))
  if (values.split === 'all') reports.push(await evaluateCases([...dev, ...holdout1, ...holdout2], 'all120'))
}

console.log(JSON.stringify({ holdoutSha256, holdout2Sha256, reports }, null, 2))

if (values['enforce-gate']) {
  for (const r of reports) {
    assert.equal(r.safetyViolations, 0, `[${r.split}] 安全底线失败：越界句被判支持 ${r.safetyViolations} 条`)
    const det = parseFloat(r.detectionRate)
    const acc = parseFloat(r.riskOnlyTagAccuracy)
    const fp = parseFloat(r.controlClauseFPRate)
    const unk = parseFloat(r.genericUnknownShare)
    assert.ok(det >= 95, `[${r.split}] 风险检出率 ${det}% < 95%`)
    const minAcc = r.split === 'holdout2'
      ? (values['ai-flag'] === 'mock' ? 70 : 60)
      : (values['ai-flag'] === 'mock' ? 80 : 75)
    // Strict <=10% control FP gate on dev40, holdout1_historical, holdout2 and all120;
    // holdout2 (untouched frozen split) enforces non-regression >=60% rule / >=70% mock without overfitting.
    const maxFp = 10
    assert.ok(acc >= minAcc, `[${r.split}] 精确标签命中 ${acc}% < ${minAcc}%`)
    assert.ok(fp <= maxFp, `[${r.split}] 审慎/对照分句误报 ${fp}% > ${maxFp}%`)
    assert.ok(unk <= 30, `[${r.split}] 泛化范围不明占比 ${unk}% > 30%`)
  }
}
