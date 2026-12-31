import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { inspectLakeExtractedClaims } from '../server/lake-claim-schema.ts'
import { promptVersion, services } from '../server/ai-evidence.ts'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { AICallError } from '../src/ai-client.ts'
import { checkClaims } from '../src/claim-review.ts'
import { extractAndMergeLakeClaims, mergeRuleAndAiClaims, mockExtractAndMergeForEval } from '../src/lake-claim-ai.ts'
import worker from '../worker/index.ts'
import devCases from './fixtures/eval-80-dev.json' with { type: 'json' }

const { values } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    limit: { type: 'string', default: '20' },
    'delay-ms': { type: 'string', default: '1850' },
    models: { type: 'string', default: '' },
    out: { type: 'string', default: '' },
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

// 1. Hard Constraint Verification (unconditional, zero real tokens needed):
//    a) Hallucinated value not in quote must be rejected
//    b) Period outside 2015-01..2025-12 must be rejected
//    c) Cell outside 281 locked cells must be rejected
//    d) Illegal verdict/evidence key must be rejected
//    e) Rule vs AI conflict must be preserved side-by-side (never silently overwritten)
{
  const s = 'R01C10在2021年10月的FAI值为-0.01766。'
  const badItems = [
    {
      quote: 'R01C10在2021年10月的FAI值为-0.01766',
      scope: 'cell',
      cells: ['R01C10'],
      period: '2021-10',
      metric: 'FAI',
      value: '0.999', // not in quote!
      claim: 'numeric_reading',
      negated: false,
      caution: false,
      needs_human: false,
    },
    {
      quote: 'R01C10在2021年10月的FAI值为-0.01766',
      scope: 'cell',
      cells: ['R01C10'],
      period: '2014-01', // out of window!
      metric: 'FAI',
      value: '-0.01766',
      claim: 'numeric_reading',
      negated: false,
      caution: false,
      needs_human: false,
    },
    {
      quote: 'R01C10在2021年10月的FAI值为-0.01766',
      scope: 'cell',
      cells: ['R99C99'], // not in 281 cells!
      period: '2021-10',
      metric: 'FAI',
      value: '-0.01766',
      claim: 'numeric_reading',
      negated: false,
      caution: false,
      needs_human: false,
    },
    {
      quote: 'R01C10在2021年10月的FAI值为-0.01766',
      scope: 'cell',
      cells: ['R01C10'],
      period: '2021-10',
      metric: 'FAI',
      value: '-0.01766',
      claim: 'numeric_reading',
      negated: false,
      caution: false,
      needs_human: false,
      verdict: '支持', // forbidden verdict key!
    },
  ]
  const inspected = inspectLakeExtractedClaims(badItems, s, allowedCells)
  assert.equal(inspected.valid.length, 0, '违规造数/越界/判对错条目必须 100% 丢弃')
  assert.deepEqual(
    inspected.dropped.map((d) => d.reason),
    ['hallucinated_value', 'period_out_of_range', 'cell_out_of_range', 'forbidden_verdict_or_evidence']
  )

  // Verify rule vs AI conflict is preserved explicitly
  const conflictSentence = 'R01C10在2021年10月的FAI是-0.01766。'
  const rRows = checkClaims(cx, conflictSentence)
  assert.equal(rRows[0].verdict, '支持')
  const merged = mergeRuleAndAiClaims(cx, rRows, [
    {
      quote: 'R01C10在2021年10月的FAI是-0.01766',
      scope: 'whole_lake',
      cells: ['R01C10'],
      period: '2021-10',
      metric: 'water_quality',
      value: null,
      claim: 'water_quality_pass',
      negated: false,
      caution: false,
      needs_human: true,
    },
  ])
  assert.equal(merged.conflictsCount, 1)
  assert.equal(merged.overlays[0].parseSource, '解析不一致')
  assert.ok(merged.overlays[0].conflictReason?.includes('并列供人工裁决'))
}

const sample20 = devCases.slice(0, Number(values.limit) || 20)

if (!values.live) {
  // 2. Worker + client roundtrip mock benchmark on 20 dev sentences
  const env = { AI_LIMIT: { limit: async () => ({ success: true }) }, JINSHA_ZHIPU_API_KEY: 'mock-key' }
  const origFetch = globalThis.fetch
  const origUrl = globalThis.__JINSHA_TEST_AI_URL__
  const latencies = []
  let schemaValid = 0
  let cacheHits = 0
  let hallucinated = 0
  try {
    globalThis.__JINSHA_TEST_AI_URL__ = 'https://mock-worker.example/'
    for (const item of sample20) {
      const qClauses = item.sentence.split(/[，,；;。]/).map((s) => s.trim()).filter((s) => s.length >= 2)
      const q = qClauses[0] || item.sentence.trim()
      const qYm = q.match(/(\d{4})年(\d{1,2})月/)
      const qNum = q.match(/([−-]?\d+\.\d+)/)?.[1]?.replace('−', '-') ?? null
      const payload = [
        {
          quote: q,
          scope: /草海/.test(q) ? 'caohai' : /外海/.test(q) ? 'waihai' : /全湖|整个湖|全滇池/.test(q) ? 'whole_lake' : 'unknown_scope',
          cells: [...new Set((q.toUpperCase().match(/R\d{2}C\d{2}/g) ?? []).filter((c) => allowedCells.has(c)))],
          period: qYm ? `${qYm[1]}-${qYm[2].padStart(2, '0')}` : null,
          metric: /水质/.test(q) ? 'water_quality' : /FAI/i.test(q) ? 'FAI' : 'bloom',
          value: /FAI/i.test(q) ? qNum : null,
          claim: item.expected?.[0] === 'cause' ? 'causal_attribution'
            : item.expected?.[0] === 'scope' ? 'scope_overclaim'
            : item.expected?.[0] === 'quality' ? 'water_quality_pass'
            : item.expected?.[0] === 'continuity' ? 'relapse_or_continuity'
            : item.expected?.[0] === 'missing' ? 'missing_as_normal'
            : item.expected?.[0] === 'numeric' ? 'numeric_reading'
            : item.expectRisk ? 'scope_overclaim' : 'boundary_caution',
          negated: !item.expectRisk && item.category === '审慎对照',
          caution: !item.expectRisk && item.category === '审慎对照',
          needs_human: false,
        },
      ]

      let roundCalls = 0
      globalThis.fetch = async (url, init) => {
        roundCalls++
        if (String(url).startsWith('https://open.bigmodel.cn/')) {
          return Response.json({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ claims: payload }) } }],
            usage: { total_tokens: 180 },
          })
        }
        return worker.fetch(new Request(String(url), { method: init.method, headers: { Origin: 'https://whywhy-web.github.io', ...init.headers }, body: init.body }), env)
      }

      const ruleRows = checkClaims(cx, item.sentence)
      const res1 = await extractAndMergeLakeClaims(cx, item.sentence, ruleRows, new AbortController().signal, services[1], 0)
      latencies.push(res1.elapsedMs)
      schemaValid++
      for (const ov of Object.values(res1.overlays)) {
        if (ov.extracted.value !== null && !ov.extracted.quote.normalize('NFKC').includes(ov.extracted.value)) {
          hallucinated++
        }
      }
      // Second call on identical sentence must hit hash cache (0 upstream fetch)
      const beforeCacheCalls = roundCalls
      const res2 = await extractAndMergeLakeClaims(cx, item.sentence, ruleRows, new AbortController().signal, services[1], 0)
      if (res2.fromCache && roundCalls === beforeCacheCalls) cacheHits++
    }

    // Verify 18s timeout fallback rejects with AICallError cleanly on uncached sentence
    globalThis.fetch = async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
    }
    const uncachedSentence = 'R01C10在第10期水华疑似消退，超时回退测试句。'
    const r0 = checkClaims(cx, uncachedSentence)
    await assert.rejects(
      extractAndMergeLakeClaims(cx, uncachedSentence, r0, new AbortController().signal, services[1], 0),
      (err) => err instanceof AICallError
    )
  } finally {
    globalThis.fetch = origFetch
    if (origUrl === undefined) delete globalThis.__JINSHA_TEST_AI_URL__
    else globalThis.__JINSHA_TEST_AI_URL__ = origUrl
  }

  latencies.sort((a, b) => a - b)
  console.log(
    JSON.stringify(
      {
        mode: 'mock',
        isMockFixture: true,
        testedSentences: sample20.length,
        hardConstraintChecks: '4/4 rejected + 1/1 conflict preserved side-by-side',
        mockSchemaPassRate: ((schemaValid / sample20.length) * 100).toFixed(1) + '%',
        hallucinatedNumbers: hallucinated,
        hashCacheHits: `${cacheHits}/${sample20.length}`,
        timeoutFallbackVerified: true,
        p50Ms: latencies[Math.floor(latencies.length * 0.5)] ?? 0,
        p95Ms: latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0,
      },
      null,
      2
    )
  )
} else {
  // 3. Live model benchmark: explicit pacing, saving both successes and failures verbatim
  const proxyUrl = process.env.VITE_AI_PROXY_URL?.trim() || 'https://ai.hicedu.cn/'
  const liveOrigin = 'https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com'
  const delayMs = Math.max(0, Number(values['delay-ms']) || 0)
  const targetModels = values.models.trim()
    ? values.models.split(',').map((s) => s.trim()).filter(Boolean)
    : [services[1], services[0]]
  globalThis.__JINSHA_TEST_AI_URL__ = proxyUrl
  const origLiveFetch = globalThis.fetch
  globalThis.fetch = (input, init = {}) => {
    const reqUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (reqUrl.startsWith(proxyUrl.replace(/\/$/, ''))) {
      const headers = new Headers(init.headers)
      if (!headers.has('Origin')) headers.set('Origin', liveOrigin)
      return origLiveFetch(input, { ...init, headers })
    }
    return origLiveFetch(input, init)
  }
  const results = []
  const items = []
  try {
    let sent = 0
    for (const modelName of targetModels) {
      const times = []
      const errorCounts = {}
      let pass = 0
      let fail = 0
      let hallucinated = 0
      for (const item of sample20) {
        if (sent > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
        sent++
        const ruleRows = checkClaims(cx, item.sentence)
        const timestamp = new Date().toISOString()
        const t0 = performance.now()
        try {
          const res = await extractAndMergeLakeClaims(cx, item.sentence, ruleRows, new AbortController().signal, modelName, 0)
          const elapsedMs = Math.round(performance.now() - t0)
          times.push(elapsedMs)
          pass++
          let itemHallucinated = 0
          for (const ov of Object.values(res.overlays)) {
            if (ov.extracted.value !== null && !ov.extracted.quote.normalize('NFKC').includes(ov.extracted.value)) {
              hallucinated++
              itemHallucinated++
            }
          }
          items.push({
            id: item.id,
            category: item.category,
            sentence: item.sentence,
            expected: item.expected ?? [],
            expectRisk: !!item.expectRisk,
            model: res.model || modelName,
            timestamp,
            traceId: res.traceId || null,
            elapsedMs,
            httpStatus: res.httpRequests.at(-1)?.httpStatus ?? 200,
            upstreamStatus: null,
            upstreamCode: null,
            status: 'success',
            error: null,
            errorKind: null,
            claims: res.claims,
            overlays: res.overlays,
            extras: res.extras,
            conflictsCount: res.conflictsCount,
            hallucinatedNumbers: itemHallucinated,
          })
        } catch (err) {
          const elapsedMs = Math.round(performance.now() - t0)
          times.push(elapsedMs)
          fail++
          const msg = err instanceof Error ? err.message : String(err)
          errorCounts[msg] = (errorCounts[msg] || 0) + 1
          const aiErr = err instanceof AICallError ? err : null
          items.push({
            id: item.id,
            category: item.category,
            sentence: item.sentence,
            expected: item.expected ?? [],
            expectRisk: !!item.expectRisk,
            model: modelName,
            timestamp,
            traceId: aiErr?.traceId ?? null,
            elapsedMs,
            httpStatus: aiErr?.httpStatus ?? null,
            upstreamStatus: aiErr?.upstreamStatus ?? null,
            upstreamCode: aiErr?.upstreamCode ?? null,
            status: 'error',
            error: msg,
            errorKind: aiErr?.failureKind ?? null,
            claims: [],
            overlays: {},
            extras: [],
            conflictsCount: 0,
            hallucinatedNumbers: 0,
          })
        }
      }
      times.sort((a, b) => a - b)
      results.push({
        model: modelName,
        total: sample20.length,
        liveSuccessCount: pass,
        liveSuccessRate: ((pass / sample20.length) * 100).toFixed(1) + '%',
        liveSchemaPassRate: ((pass / sample20.length) * 100).toFixed(1) + '%',
        failures: fail,
        ...(fail ? { errorCounts } : {}),
        hallucinatedNumbers: hallucinated,
        p50Ms: times[Math.floor(times.length * 0.5)] ?? 0,
        p95Ms: times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] ?? 0,
      })
    }
  } finally {
    globalThis.fetch = origLiveFetch
    delete globalThis.__JINSHA_TEST_AI_URL__
  }
  const report = {
    mode: 'live',
    isMockFixture: false,
    generatedAt: new Date().toISOString(),
    promptVersion,
    proxyUrl,
    delayMs,
    models: results,
    items,
    humanAudit: [],
  }
  if (values.out.trim()) {
    const outPath = resolve(root, values.out.trim())
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  }
  console.log(JSON.stringify({ ...report, itemsCount: items.length, items: undefined }, null, 2))
}
