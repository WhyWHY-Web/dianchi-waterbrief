import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { checkClaims } from '../src/claim-review.ts'
import { lockBrief } from '../src/brief-editions.ts'
import { ruleSpans } from '../src/brief-language.ts'
import cases from './fixtures/blind-unseen-cases.json' with { type: 'json' }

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
const lock = lockBrief(cx)

assert.ok(cases.length >= 20, '盲测集必须至少包含 20 句')

let riskTotal = 0
let riskVerdictHit = 0
let riskTagHit = 0
let controlTotal = 0
let controlEditorialFP = 0
let controlVerdictFP = 0
const missedRiskTags = []
const falsePositives = []
const details = []

for (const item of cases) {
  const rows = checkClaims(cx, item.sentence)
  const hasFlaggedVerdict = rows.some((r) => r.verdict !== '支持')
  const editorialCodes = ruleSpans(rows, !!lock.checklist.length).map((r) => r.code)
  const riskCodes = [...new Set(rows.flatMap((r) => r.lakeRisks ?? []))]
  const matchedAnyExpectedTag = item.expected.some((code) => riskCodes.includes(code) || editorialCodes.includes(code))
  if (item.expectRisk) {
    riskTotal++
    if (hasFlaggedVerdict) riskVerdictHit++
    if (matchedAnyExpectedTag) {
      riskTagHit++
    } else {
      missedRiskTags.push({
        id: item.id,
        sentence: item.sentence,
        expected: item.expected,
        actualVerdicts: rows.map((r) => r.verdict),
        actualRiskCodes: riskCodes,
      })
    }
  } else {
    controlTotal++
    if (editorialCodes.length > 0 || riskCodes.length > 0) controlEditorialFP++
    if (hasFlaggedVerdict) {
      controlVerdictFP++
      falsePositives.push({
        id: item.id,
        sentence: item.sentence,
        verdicts: rows.map((r) => ({ text: r.text, verdict: r.verdict, gaps: r.gaps })),
        editorialCodes,
      })
    }
  }
  details.push({
    id: item.id,
    group: item.group,
    expectRisk: item.expectRisk,
    flagged: hasFlaggedVerdict,
    matchedExpectedTag: item.expectRisk ? matchedAnyExpectedTag : undefined,
    verdicts: rows.map((r) => r.verdict),
    riskCodes,
    editorialCodes,
  })
}

console.log(
  JSON.stringify(
    {
      totalSentences: cases.length,
      riskTotal,
      riskVerdictHit,
      riskVerdictHitRate: ((riskVerdictHit / riskTotal) * 100).toFixed(1) + '%',
      riskTagHit,
      riskTagHitRate: ((riskTagHit / riskTotal) * 100).toFixed(1) + '%',
      controlTotal,
      controlEditorialFP,
      editorialFalsePositiveRate: ((controlEditorialFP / controlTotal) * 100).toFixed(1) + '%',
      controlVerdictFP,
      verdictFalsePositiveRate: ((controlVerdictFP / controlTotal) * 100).toFixed(1) + '%',
      missedRiskTags,
      falsePositives,
      details,
    },
    null,
    2
  )
)
