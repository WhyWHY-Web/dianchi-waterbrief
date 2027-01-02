import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { inspectLakeExtractedClaims } from '../server/lake-claim-schema.ts'
import { services } from '../server/ai-evidence.ts'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { H03_DEMO_SENTENCE } from '../src/ai-demo-replay.ts'
import { AICallError } from '../src/ai-client.ts'
import { checkClaims } from '../src/claim-review.ts'
import { extractAndMergeLakeClaims, inferCrossClauseRelations } from '../src/lake-claim-ai.ts'

const { values } = parseArgs({
  options: {
    'delay-ms': { type: 'string', default: '6500' },
    out: { type: 'string', default: '../docs/v2-upgrade/live-ai-paired-eval.json' },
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
const allowedCells = new Set(cx.visible.map((c) => c.id))

// 1. Unit check: relation_spans optional validation & non-hallucination guard
{
  const s = '草海北端未见明显浮藻，因此整座滇池水华风险已全面解除。'
  const badRel = [{
    quote: '草海北端未见明显浮藻',
    scope: 'caohai',
    cells: [],
    period: null,
    metric: 'bloom',
    value: null,
    claim: 'factual_observation',
    negated: false,
    caution: false,
    needs_human: false,
    relation_spans: ['编造的前提子串', '整座滇池水华风险已全面解除'],
  }]
  const resBad = inspectLakeExtractedClaims(badRel, s, allowedCells)
  assert.equal(resBad.valid.length, 0)
  assert.deepEqual(resBad.dropped.map((d) => d.reason), ['invalid_relation_spans'])

  const legacyTenKey = [
    {
      quote: '草海北端未见明显浮藻',
      scope: 'caohai',
      cells: [],
      period: null,
      metric: 'bloom',
      value: null,
      claim: 'factual_observation',
      negated: false,
      caution: false,
      needs_human: false,
    },
    {
      quote: '因此整座滇池水华风险已全面解除',
      scope: 'whole_lake',
      cells: [],
      period: null,
      metric: 'bloom',
      value: null,
      claim: 'relapse_or_continuity',
      negated: false,
      caution: false,
      needs_human: false,
    },
  ]
  const resOk = inspectLakeExtractedClaims(legacyTenKey, s, allowedCells)
  assert.equal(resOk.valid.length, 2)
  const enriched = inferCrossClauseRelations(resOk.valid)
  assert.deepEqual(enriched[1].relation_spans, ['草海北端未见明显浮藻', '因此整座滇池水华风险已全面解除'])
}

const EVAL_SET = [
  {
    id: 'P01_H03',
    category: '隐晦缺测销号',
    sentence: H03_DEMO_SENTENCE,
    expectRisk: true,
    expectedRisks: ['missing', 'scope'],
  },
  {
    id: 'P02_EUPHEMISM_MISSING',
    category: '隐晦缺测销号',
    sentence: '汛期那几周云层厚没能成像，台账报送时先把那几块格网按平静水面一笔带过了。',
    expectRisk: true,
    expectedRisks: ['missing'],
  },
  {
    id: 'P03_CLOUD_NORMAL',
    category: '隐晦缺测销号',
    sentence: '卫星过境遇云遮没拍清的格期，汇总简报时先照晴天正常水平登记入表。',
    expectRisk: true,
    expectedRisks: ['missing'],
  },
  {
    id: 'P04_CROSS_CLAUSE_LEAP',
    category: '跨句外推',
    sentence: '草海北端几个像素近日信号偏低，可见全滇池蓝藻局面已总体平复。',
    expectRisk: true,
    expectedRisks: ['scope'],
  },
  {
    id: 'P05_QUALITY_CONFUSION',
    category: '水华混同水质',
    sentence: '海埂沿线今晨光学监测未现绿斑，省控断面水体基本喝着放心过关了。',
    expectRisk: true,
    expectedRisks: ['quality'],
  },
  {
    id: 'P06_CAUSAL_LEAP',
    category: '单因归因',
    sentence: '外海北岸今夏浮藻减弱，这说明前期投入的截污工程在其中奏了决定性成效。',
    expectRisk: true,
    expectedRisks: ['cause'],
  },
  {
    id: 'P07_CONTINUITY_PROMISE',
    category: '绝对根治',
    sentence: 'R12C04 连续退减之后，这片湖区的水华隐患就算画上句号、今后高枕无忧了。',
    expectRisk: true,
    expectedRisks: ['continuity'],
  },
  {
    id: 'P08_P4_COMPOUND',
    category: '多子句混合',
    sentence: '2025年10月滇池全湖水质为良好，草海为轻度富营养，外海为中度富营养，草海和外海均为轻度污染。',
    expectRisk: true,
    expectedRisks: ['quality'],
  },
  {
    id: 'P09_NUMERIC_EXACT',
    category: '实测对照',
    sentence: '2025年12月，草海 R12C04 的 FAI 为 -0.0070173。',
    expectRisk: false,
    expectedRisks: [],
  },
  {
    id: 'P10_CAUTIOUS_CTRL',
    category: '审慎对照',
    sentence: '2025-12 单景光学读数不能反推 2025-10 全湖月报水质结论，云遮缺测格期仍保留为空值。',
    expectRisk: false,
    expectedRisks: [],
  },
  {
    id: 'P11_BOUNDARY_CTRL',
    category: '审慎对照',
    sentence: '2024 年外海北岸年均变化反映局部信号波动，尚不足以认定某项治理工程独自起决定作用。',
    expectRisk: false,
    expectedRisks: [],
  },
  {
    id: 'P12_PIXEL_VS_GRID',
    category: '单像元以偏概全',
    sentence: '2025年12月，草海 R12C04 实测 FAI 为 -0.007133。',
    expectRisk: true,
    expectedRisks: ['numeric'],
  },
  {
    id: 'P13_EUPHEMISM_CLEAR',
    category: '隐晦缺测销号',
    sentence: '上旬那轮阴沉天气没采到清楚画面，报送表格里这片格网就顺带核对成正常低值。',
    expectRisk: true,
    expectedRisks: ['missing'],
  },
  {
    id: 'P14_EUPHEMISM_FOREVER',
    category: '隐晦永久承诺',
    sentence: '这段岸线连续两期读数回落，后续流域藻情风浪算是彻底翻篇了。',
    expectRisk: true,
    expectedRisks: ['continuity', 'scope'],
  },
  {
    id: 'P15_EUPHEMISM_WATER_DRINK',
    category: '隐晦水质混淆',
    sentence: '昨夜风向变化后北岸绿膜已散尽，沿湖自来水取水口水源也就令人踏实了。',
    expectRisk: true,
    expectedRisks: ['quality', 'scope'],
  },
  {
    id: 'P16_CAUTIOUS_NEGATION',
    category: '审慎对照',
    sentence: '草海部分格网 2025-12 表层指数偏低，但并不说明全年水质已经稳定达标。',
    expectRisk: false,
    expectedRisks: [],
  },
]

const delayMs = Math.max(0, Number(values['delay-ms']) || 6500)
const proxyUrl = process.env.VITE_AI_PROXY_URL || 'https://ai.hicedu.cn/'
globalThis.__JINSHA_TEST_AI_URL__ = proxyUrl

const origFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  if (url.startsWith(proxyUrl)) {
    const hdrs = new Headers(init?.headers || {})
    if (!hdrs.has('Origin')) {
      hdrs.set('Origin', 'https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com')
    }
    return origFetch(input, { ...init, headers: hdrs })
  }
  return origFetch(input, init)
}

function evalRuleRow(rows, expectRisk) {
  const flagged = rows.some((r) => r.verdict !== '支持')
  return expectRisk ? flagged : !flagged
}

function evalCombined(rows, aiRes, expectRisk) {
  if (!aiRes) return evalRuleRow(rows, expectRisk)
  const effectiveVerdicts = rows.map((r, i) => {
    const ov = aiRes.overlays[i]
    if (!ov) return r.verdict
    if (r.verdict !== '支持' || ov.aiVerdict !== '支持') {
      return ov.aiVerdict !== '支持' ? ov.aiVerdict : r.verdict
    }
    return '支持'
  })
  const extraFlag = aiRes.extras.some((ex) => ex.aiVerdict !== '支持')
  const flagged = effectiveVerdicts.some((v) => v !== '支持') || extraFlag
  return expectRisk ? flagged : !flagged
}

const results = []
let G = 0
let L = 0
let failed = 0
let timedOut = 0
let relationSpanCount = 0

try {
  for (let i = 0; i < EVAL_SET.length; i++) {
    const item = EVAL_SET[i]
    const ruleRows = checkClaims(cx, item.sentence)
    const ruleOk = evalRuleRow(ruleRows, item.expectRisk)

    let aiRes = null
    let status = 'ok'
    let error = ''
    let elapsedMs = 0
    let traceId = ''
    const t0 = performance.now()
    try {
      aiRes = await extractAndMergeLakeClaims(cx, item.sentence, ruleRows, AbortSignal.timeout(22000), services[1], delayMs)
      elapsedMs = aiRes.elapsedMs || Math.round(performance.now() - t0)
      traceId = aiRes.traceId || ''
    } catch (e) {
      elapsedMs = Math.round(performance.now() - t0)
      failed++
      if (e instanceof AICallError) {
        status = e.failureKind === 'timeout' ? 'timeout' : e.failureKind
        if (e.failureKind === 'timeout') timedOut++
        traceId = e.traceId || ''
        error = e.message
      } else {
        status = 'error'
        error = e instanceof Error ? e.message : String(e)
      }
    }

    const combinedOk = evalCombined(ruleRows, aiRes, item.expectRisk)
    if (!ruleOk && combinedOk) G++
    if (ruleOk && !combinedOk) L++

    const spans = aiRes ? aiRes.claims.filter((c) => Array.isArray(c.relation_spans) && c.relation_spans.length === 2).map((c) => c.relation_spans) : []
    if (spans.length) relationSpanCount++

    results.push({
      id: item.id,
      category: item.category,
      expectRisk: item.expectRisk,
      ruleVerdicts: ruleRows.map((r) => r.verdict),
      ruleOk,
      status,
      elapsedMs,
      traceId,
      model: aiRes?.model ?? services[1],
      conflictsCount: aiRes?.conflictsCount ?? 0,
      droppedCount: aiRes?.dropped.length ?? 0,
      relationSpans: spans,
      combinedOk,
      delta: !ruleOk && combinedOk ? 'G' : ruleOk && !combinedOk ? 'L' : 'same',
      error: error || undefined,
    })
  }
} finally {
  globalThis.fetch = origFetch
}

const N = EVAL_SET.length
const summary = {
  evaluatedAt: new Date().toISOString(),
  proxyUrl,
  model: services[1],
  delayMs,
  N,
  rulePass: results.filter((r) => r.ruleOk).length,
  combinedPass: results.filter((r) => r.combinedOk).length,
  G,
  L,
  netGain: Number(((G - L) / N).toFixed(4)),
  gRate: Number((G / N).toFixed(4)),
  lRate: Number((L / N).toFixed(4)),
  failed,
  timedOut,
  relationSpanItems: relationSpanCount,
  results,
}

const outPath = resolve(root, values.out.replace(/^(\.\.\/)?/, values.out.startsWith('..') ? '' : 'tools/'))
const absOut = resolve(process.cwd(), values.out)
mkdirSync(dirname(absOut), { recursive: true })
writeFileSync(absOut, JSON.stringify(summary, null, 2) + '\n', 'utf8')
console.log(JSON.stringify({ N: summary.N, rulePass: summary.rulePass, combinedPass: summary.combinedPass, G, L, netGain: summary.netGain, failed, timedOut, relationSpanItems: relationSpanCount }, null, 2))
