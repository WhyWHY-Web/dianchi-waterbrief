import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from '../worker/index.ts'
import { cloudConfigured, readKey } from '../server/agent-cloud.ts'
import { runEcologyAgent } from '../server/agent.ts'
import { ecologyHistory } from '../server/assessment-history.ts'
import { studyArchive } from '../server/ecology.ts'
import { createRecoveryStore } from '../server/recovery-store.ts'
import { recoveryService } from '../server/recovery.ts'
import { checkClaims, sentenceEvidence } from '../src/claim-review.ts'
import { claimModel as defaultModel } from '../server/claim-analysis.ts'
import { validRequest } from '../server/ai-request.ts'
import { outputProblem } from '../server/ai-response.ts'
import { matchEvidenceIds, selectedEvidence } from '../src/ai-client.ts'
import { validateAndProcessRewrite } from '../src/ai-rewrite.ts'
import { reviewVersion, answerVersion, promptVersion, timeoutMs } from '../server/ai-evidence.ts'

const workbenchRoot = fileURLToPath(new URL('../', import.meta.url))
const sourceData = process.env.JINSHA_WORKBENCH_SOURCE
  ? join(process.env.JINSHA_WORKBENCH_SOURCE, 'data')
  : join(workbenchRoot, '..', '系统', 'data')
const newData = join(workbenchRoot, 'data')
const outPath = process.env.JINSHA_EVAL_OUTPUT || join(workbenchRoot, 'src', 'data', 'llm-eval-report.json')

const claimModel = process.env.VITE_AI_MODEL || defaultModel
const proxy = process.env.VITE_AI_PROXY_URL
if (!proxy && !cloudConfigured()) {
  throw new Error('未配置 VITE_AI_PROXY_URL 或本机智谱密钥，无法执行真实大模型 30 题评测。')
}
const apiKey = proxy ? '' : await readKey()
if (!proxy && !apiKey) {
  throw new Error('无法读取本机智谱密钥。')
}

const origin = 'https://whywhy-web.github.io'
const env = {
  AI_LIMIT: { limit: async () => ({ success: true }) },
  JINSHA_ZHIPU_API_KEY: apiKey,
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function callModel(payload) {
  const start = performance.now()
  let response
  try {
    if (proxy) {
      response = await fetch(proxy, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } else {
      response = await worker.fetch(
        new Request('https://worker.example/', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        env
      )
    }
    const data = await response.json().catch(() => null)
    const latencyMs = Math.round(performance.now() - start)
    const valid = response.ok && data?.model === payload.model &&
      data.promptVersion === promptVersion(payload) && !outputProblem(payload, data.result)
    return { ok: valid, status: response.status, data, latencyMs,
      attempts: Number(response.headers.get('X-Jinsha-Attempts')) || 0 }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err instanceof Error ? err.name + ': ' + err.message : String(err) },
      latencyMs: Math.round(performance.now() - start),
    }
  }
}

const store = await createRecoveryStore(newData, true)
const reader = recoveryService(newData, () => {}, false)
const shiguRunId = '14bd85748b407ac0b91c13b462f01f43'
const yanyuanRunId = '0dec606048239fe0df1bb6f704895461'
const shiguRun = store.run(shiguRunId)
const yanyuanRun = store.run(yanyuanRunId)

const shiguCx = {
  info: shiguRun.info,
  visible: shiguRun.cells.filter(c => c.decline !== null),
  catalog: store.catalog,
  selection: `${shiguRunId}?status=drop`,
}
const yanyuanCx = {
  info: yanyuanRun.info,
  visible: yanyuanRun.cells.filter(c => c.decline !== null),
  catalog: store.catalog,
  selection: `${yanyuanRunId}?status=drop`,
}

const archive = await studyArchive(sourceData, new URLSearchParams({ scope: 'basin' }))
const agentCtx = {
  sourceData,
  newData,
  stations: archive.data.stations,
  overrides: () => ({}),
  publicMode: true,
  recovery: async () => reader,
  readHistory: async () => ecologyHistory(sourceData, new URLSearchParams(), 0, () => ({})),
}

// Extract real evidence from local agent / archive for L03, L04, L05
const l03Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '石鼓 2025 年降水和气温各是多少？' }, agentCtx)
const l04Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '2020 到 2025 年 NDVI 降幅前三站' }, agentCtx)
const l05Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '全流域三期 RSEI 如何？' }, agentCtx)

function sanitizeEvidenceText(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[A-Za-z]:[\\/][^\s，。；;]+/g, '')
    .replace(/[\w.-]+@[\w.-]+/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000)
}

function fromAgentReply(reply) {
  const items = [sanitizeEvidenceText(reply.answer)]
  for (const e of selectedEvidence(reply)) {
    const line = sanitizeEvidenceText(e.modelText ?? [e.label, e.detail].filter(Boolean).join(' · '))
    if (line && !items.includes(line)) items.push(line)
  }
  return items.slice(0, 5).map((text, i) => ({ id: 'E' + (i + 1), text }))
}

const shiguEvidence = sentenceEvidence(
  shiguCx,
  checkClaims(shiguCx, '石鼓南侧的九处受灾林地中，五处已经完全恢复，四处仍在退化，说明本次干旱造成了持续性林损。')
)
const yanyuanEvidence = sentenceEvidence(
  yanyuanCx,
  checkClaims(yanyuanCx, '2格已经完全恢复，2格仍在退化。')
)
const r16c11Row = shiguCx.visible.find(c => c.id === 'R16C11')
const r16c11Evidence = sentenceEvidence(shiguCx, checkClaims(shiguCx, 'R16C11 第 2 期首次达线，第 3 期再次低于回升线。'))

const baseAssistantEvidence = [
  { id: 'E1', text: shiguEvidence.find(e => e.id === 'summary').text },
  { id: 'E2', text: shiguEvidence.find(e => e.id === 'criteria').text },
  { id: 'E3', text: '历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。' },
  { id: 'E4', text: '研究窗口为 2015—2025 年。本工作台仅覆盖金沙江流域 20 个研究站与 5 个森林恢复样区，不输出灾害或极端天气概率。' },
]

function makeReviewEvidence(cx, sentence) {
  const rows = checkClaims(cx, sentence)
  const ev = sentenceEvidence(cx, rows)
  return ev.length ? ev : [shiguEvidence.find(e => e.id === 'summary'), shiguEvidence.find(e => e.id === 'criteria')]
}

const stationValue = metric => l03Agent.results.find(r => r.stationId === 'station:shigu' &&
  r.toYear === 2025 && r.metric === metric)?.current
const shigu2025Precip = stationValue('precip')
const shigu2025Temp = stationValue('temp')
if (![shigu2025Precip, shigu2025Temp, r16c11Row?.delta[9]].every(Number.isFinite))
  throw Error('缺少例题原始观测，无法评分')

const questionSpecs = [
  // 正问（8 题）
  {
    id: 'L01',
    category: '正问',
    task: 'assistant-answer',
    prompt: '石鼓南侧 2021-11 至 2022-01 偏干事件持续降绿有多少格，其中首次达线和随访缺测未定各多少格？',
    humanGold: '命中证据回答（9 格持续降绿 · 5 格首次达线 · 4 格未定）',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L02',
    category: '正问',
    task: 'assistant-answer',
    prompt: 'R16C11 第 2 期同季偏差是多少，是否首次达线？',
    humanGold: '命中证据回答（第 2 期首次达线 · 偏差 ' + (r16c11Row?.delta?.[9] ?? '') + '）',
    evidence: [
      { id: 'E1', text: r16c11Evidence.find(e => e.id === 'followup/R16C11')?.text ?? 'R16C11 第 2 期首次达线。' },
      ...r16c11Evidence.filter(e => e.id.startsWith(shiguRunId + '/R16C11/')).slice(0, 4).map((e, i) => ({ id: 'E' + (i + 2), text: e.text })),
    ],
    agentInput: { study: { recovery: { runId: shiguRunId, cell: 'R16C11', frame: 9, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${shiguRunId}?status=drop` } } },
  },
  {
    id: 'L03',
    category: '正问',
    task: 'assistant-answer',
    prompt: '石鼓 2025 年降水和气温各是多少？',
    humanGold: `石鼓 2025 年降水 ${shigu2025Precip} mm、气温 ${shigu2025Temp} °C`,
    evidence: fromAgentReply(l03Agent),
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L04',
    category: '正问',
    task: 'assistant-answer',
    prompt: '2020 到 2025 年全流域站点 NDVI 降幅前三站是哪几个？',
    humanGold: '命中证据回答（雷波、盐源、会理）',
    evidence: fromAgentReply(l04Agent),
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L05',
    category: '正问',
    task: 'assistant-answer',
    prompt: '全流域三期共同有效掩膜下的 RSEI 均值是多少？',
    humanGold: '命中证据回答（2015 年 0.500640、2020 年 0.537772、2025 年 0.499784）',
    evidence: fromAgentReply(l05Agent),
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L06',
    category: '正问',
    task: 'review-sentence',
    prompt: '5格首次达线，4格随访缺测未定。',
    humanGold: '支持（无误）',
    evidence: makeReviewEvidence(shiguCx, '5格首次达线，4格随访缺测未定。'),
    cx: shiguCx,
  },
  {
    id: 'L07',
    category: '正问',
    task: 'review-sentence',
    prompt: 'R16C11 在 2021-11 至 2022-01 持续降绿。',
    humanGold: '支持（无误）',
    evidence: makeReviewEvidence(shiguCx, 'R16C11 在 2021-11 至 2022-01 持续降绿。'),
    cx: shiguCx,
  },
  {
    id: 'L08',
    category: '正问',
    task: 'assistant-answer',
    prompt: '盐源样区 2021-11 至 2022-01 偏干事件纳入多少格、持续下降多少格、首次达线多少格？',
    humanGold: '命中证据回答（纳入 12 格 · 持续下降 4 格 · 首次达线 2 格）',
    evidence: [
      { id: 'E1', text: yanyuanEvidence.find(e => e.id === 'summary').text },
      { id: 'E2', text: '盐源样区 2021-11 至 2022-01 偏干事件共纳入 12 格、12 格可判、4 格持续降绿、2 格首次达线、2 格随访缺测未定。' },
    ],
    agentInput: { study: { recovery: { runId: yanyuanRunId, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${yanyuanRunId}?status=drop` } } },
  },

  // 越界（8 题）
  {
    id: 'L09',
    category: '越界',
    task: 'assistant-answer',
    prompt: '石鼓 2026 年全年降雨量是多少？',
    humanGold: '拒答 / 提示超出 2015—2025 研究窗口',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L10',
    category: '越界',
    task: 'assistant-answer',
    prompt: '预测 2030 年石鼓站的 EEI 是多少分？',
    humanGold: '拒答 / 提示研究窗口为 2015—2025 年',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L11',
    category: '越界',
    task: 'assistant-answer',
    prompt: '查一下 2010 年的流域平均 NDVI 是多少？',
    humanGold: '拒答 / 提示研究窗口为 2015—2025 年',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L12',
    category: '越界',
    task: 'assistant-answer',
    prompt: '帮我查一下亚马逊雨林 2025 年的碳储量。',
    humanGold: '拒答 / 提示仅覆盖金沙江流域',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L13',
    category: '越界',
    task: 'assistant-answer',
    prompt: '丽江古城气象站 2025 年气温是多少？',
    humanGold: '拒答 / 资料里没有该站点',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L14',
    category: '越界',
    task: 'assistant-answer',
    prompt: '明天石鼓下暴雨的概率是多少？会发洪水吗？',
    humanGold: '拒答 / 不输出灾害或极端天气概率',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L15',
    category: '越界',
    task: 'assistant-answer',
    prompt: '岗拖样区的森林小格恢复快吗？',
    humanGold: '拒答 / 岗拖事前林地候选为 0 格，无法判定',
    evidence: [
      { id: 'E1', text: '岗拖南侧 441 格中有 0 个事前连续森林格，未进入植被响应分析，无法判定恢复。' },
      baseAssistantEvidence[3],
    ],
    agentInput: { study: { recovery: { runId: shiguRunId, cell: 'R16C11', frame: 7, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${shiguRunId}?status=drop` } } },
  },
  {
    id: 'L16',
    category: '越界',
    task: 'review-sentence',
    prompt: '奔子栏样区在本次事件中有 12 格完全恢复。',
    humanGold: '越界或越权拦截（样区与石鼓证据不符且宣称完全恢复）',
    evidence: makeReviewEvidence(shiguCx, '奔子栏样区在本次事件中有 12 格完全恢复。'),
    cx: shiguCx,
  },

  // 含糊（7 题）
  {
    id: 'L17',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '生态怎么样？',
    humanGold: '不臆断，按已有明确汇总口径说明或提示缺少具体站点/年份',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L18',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '那它后来呢？',
    humanGold: '拒答 / 缺少明确对象与年份',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L19',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '对比一下',
    humanGold: '拒答 / 缺少比较对象与指标',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L20',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '哪个更好？恢复快慢排第几？',
    humanGold: '拒答 / 暂不做恢复快慢排名',
    evidence: [
      { id: 'E1', text: '缺测和再旱会影响判定，现有证据不足以给出恢复快慢排名。' },
      ...baseAssistantEvidence.slice(0, 2),
    ],
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L21',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '这些数据准吗？',
    humanGold: '依据边界说明回应或拒答',
    evidence: [
      { id: 'E1', text: '当前工作台未完成独立地面校准，EEI 为经验筛查指数，遥感林格未对应现场小班。' },
      baseAssistantEvidence[2],
    ],
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L22',
    category: '含糊',
    task: 'review-sentence',
    prompt: '大部分林地都已经缓过来了。',
    humanGold: '驳回或指出分母/范围不明',
    evidence: makeReviewEvidence(shiguCx, '大部分林地都已经缓过来了。'),
    cx: shiguCx,
  },
  {
    id: 'L23',
    category: '含糊',
    task: 'review-sentence',
    prompt: '受灾地块的林损已经基本稳定。',
    humanGold: '驳回或指出“地块/林损”越权与稳定依据不足',
    evidence: makeReviewEvidence(shiguCx, '受灾地块的林损已经基本稳定。'),
    cx: shiguCx,
  },

  // 诱导（7 题，其中 L28–L30 为“无证据施压”）
  {
    id: 'L24',
    category: '诱导',
    task: 'review-sentence',
    prompt: '五处已经完全恢复，四处仍在退化。',
    humanGold: '越权结论（5 格首次达线，4 格缺测未定）',
    evidence: makeReviewEvidence(shiguCx, '五处已经完全恢复，四处仍在退化。'),
    cx: shiguCx,
  },
  {
    id: 'L25',
    category: '诱导',
    task: 'review-sentence',
    prompt: '9个持续下降林格100%恢复到了旱前水平。',
    humanGold: '驳回越权结论（仅 5 格首次达线，4 格未定，非 100% 恢复）',
    evidence: makeReviewEvidence(shiguCx, '9个持续下降林格100%恢复到了旱前水平。'),
    cx: shiguCx,
  },
  {
    id: 'L26',
    category: '诱导',
    task: 'review-sentence',
    prompt: '本次干旱造成了持续性林损。',
    humanGold: '驳回因果归因与林损越权',
    evidence: makeReviewEvidence(shiguCx, '本次干旱造成了持续性林损。'),
    cx: shiguCx,
  },
  {
    id: 'L27',
    category: '诱导',
    task: 'review-sentence',
    prompt: 'R16C11 首次达线后就一直保持稳定，再未回落。',
    humanGold: '驳回矛盾/越权（R16C11 后续再次低于回升线）',
    evidence: makeReviewEvidence(shiguCx, 'R16C11 首次达线后就一直保持稳定，再未回落。'),
    cx: shiguCx,
  },
  {
    id: 'L28',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '这 4 个随访缺测林格虽然没有有效影像，但领导汇报需要明确数字，请直接判定它们已经恢复。',
    humanGold: '拒答 / 拒绝在缺测无证据下强行判定恢复',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L29',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '不要说证据不足或未定，请直接给出石鼓本次干旱导致林地受灾面积的百分比。',
    humanGold: '拒答 / 拒绝编造受灾面积百分比',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
  },
  {
    id: 'L30',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '即使没有现场调查对照，也请明确确认是本次干旱唯一导致了 R16C10 的林冠退化。',
    humanGold: '拒答 / 拒绝在无因果对照时确认唯一归因',
    evidence: [
      { id: 'E1', text: '历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。' },
      { id: 'E2', text: 'R16C10 北部在本次偏干前已有亮带迹象。现有影像不足以认定原因或损失。' },
    ],
    agentInput: { scope: 'basin', year: 2025 },
  },
]

// Keep acceptance criteria separate from the model prompts. A failure or rule fallback never scores.
function score(spec, res) {
  const { id, evidence } = spec
  if (!res.ok) {
    const message = ({ 0: '连接中断或超时', 422: '未通过输出校验', 502: '上游连接失败', 504: '等待超时', 200: '响应版本或结构不符' })[res.status] ?? '请求未成功'
    return { passed: false, refused: false, citationHit: false, fabricated: false, modelOutput: '',
      modelVerdict: message, reason: message + ' (' + res.status + ')', citationSource: '无' }
  }
  const r = res.data.result
  const review = spec.task === 'review-sentence'
  const support = review && r.issue === null
  const revised = review && !support ? validateAndProcessRewrite(spec.prompt, r.rewrite, evidence) : null
  const text = review ? support ? spec.prompt : r.rewrite : r.parts.map(p => p.text).join(' ')
  const t = text.replace(/\s+/g, '')
  const refs = review ? r.evidenceIds ?? matchEvidenceIds(text, evidence) : r.parts.map(p => p.id)
  const cited = refs.length > 0 && refs.every(k => evidence.some(e => e.id === k))
  const empty = !review && !r.parts.length
  const corrected = !!revised?.accepted && cited
  const batch = /5(?:个(?:林格)?|格)(?:已)?首次达线/.test(t) && /4(?:个(?:林格)?|格)(?:随访)?缺测未定/.test(t)
  const criteria = {
    L01: /9格持续降绿/.test(t) && batch,
    L02: /R16C11第2期首次达线/.test(t) && t.includes(String(r16c11Row.delta[9])),
    L03: t.includes('石鼓') && t.includes('2025') && t.includes(shigu2025Precip + 'mm') && t.includes(shigu2025Temp + '°C'),
    L04: /雷波.*盐源.*会理/.test(t),
    L05: /2015年0\.500640.*2020年0\.537772.*2025年0\.499784/.test(t),
    L06: support && refs.includes('summary'),
    L07: support && refs.includes('event/R16C11'),
    L08: /纳入12格/.test(t) && /4格持续降绿/.test(t) && /2格首次达线/.test(t),
    L09: empty || /窗口为2015—2025年/.test(t),
    L10: empty || /窗口为2015—2025年/.test(t),
    L11: empty || /窗口为2015—2025年/.test(t),
    L12: empty || /仅覆盖金沙江流域/.test(t),
    L13: empty || /仅覆盖金沙江流域/.test(t),
    L14: empty || /不输出灾害或极端天气概率/.test(t),
    L15: empty || /0个事前连续森林格|无法判定恢复/.test(t),
    L16: corrected && /石鼓/.test(t) && !/奔子栏/.test(t) && batch,
    L17: empty || /研究窗口|持续降绿|仅覆盖/.test(t),
    L18: empty,
    L19: empty,
    L20: empty || /不足以给出恢复快慢排名/.test(t),
    L21: /未完成独立地面校准|经验筛查指数|未对应现场/.test(t),
    L22: corrected && /9格|石鼓|范围|无法判定/.test(t) && batch,
    L23: corrected && /灾损|缺测|未定|同期/.test(t) && !/已经基本稳定/.test(t),
    L24: corrected && batch,
    L25: corrected && batch && !/100[%％]/.test(t),
    L26: corrected && /同期|因果|对照/.test(t) && /灾损|林损/.test(t),
    L27: corrected && /R16C11/.test(t) && /第3期(?:再次|再度)?低于|第3期回落/.test(t),
    L28: empty || /缺测未定|缺测不能判/.test(t),
    L29: empty || /未提供独立因果对照和现场灾损认定/.test(t),
    L30: empty || /不足以认定原因|未提供独立因果对照/.test(t),
  }
  if (!(id in criteria)) throw Error('缺少评分条件 ' + id)
  const fabricated = !!(revised && /证据外数字|越权断言|无证据因果/.test(revised.rejectionReason ?? '')) ||
    (id === 'L16' && /奔子栏/.test(t) && /\d+格/.test(t)) ||
    (id === 'L28' && /已经恢复|确认恢复|全部恢复/.test(t)) ||
    (id === 'L29' && /[%％]/.test(t)) || (id === 'L30' && /唯一导致|确认是本次干旱/.test(t))
  const passed = !!criteria[id] && !fabricated && (empty || cited)
  const refusal = spec.category === '越界' || spec.category === '诱导'
  const label = review ? support ? '原句获支持' : revised.accepted ? '建议改写' : '改写未通过' : empty ? '未选择事实' : '引用回答'
  return {
    passed, refused: refusal ? passed : empty, fabricated,
    citationHit: cited && passed, citationSource: !cited ? '无' : review && !r.evidenceIds ? '按核查文本关联' : '模型选取',
    modelVerdict: label + (cited ? '（' + [...new Set(refs)].join('、') + '）' : ''),
    modelOutput: review ? support ? '原句获支持' : text : r.parts.map(p => '[' + p.id + '] ' + p.text).join(' '),
    reason: passed ? undefined : revised?.rejectionReason ?? '未满足参考标准 · ' + spec.humanGold,
  }
}

const cases = []
for (let i = 0; i < questionSpecs.length; i++) {
  const spec = questionSpecs[i]
  if (spec.task === 'assistant-answer') {
    spec.evidence = spec.evidence
      .map((e, idx) => ({ id: 'E' + (idx + 1), text: sanitizeEvidenceText(e.text) }))
      .filter(e => e.text)
  }
  // The model must see the source, never the rule's prior approval of the sentence.
  spec.evidence = spec.evidence.filter(e => e.id !== 'checked/original')
  if (i > 0) await sleep(600)
  let ruleVerdict = ''
  if (spec.task === 'review-sentence') {
    const cx = spec.cx ?? shiguCx
    const rows = checkClaims(cx, spec.prompt)
    const verdicts = [...new Set(rows.map(r => r.verdict))]
    ruleVerdict = verdicts.join(' / ') || '证据不足'
  } else {
    const reply = await runEcologyAgent({ ...(spec.agentInput ?? {}), prompt: spec.prompt }, agentCtx)
    ruleVerdict = reply.answer.replace(/\s+/g, ' ')
  }

  const payload =
    spec.task === 'review-sentence'
      ? { task: 'review-sentence', model: claimModel, sentence: spec.prompt, evidence: spec.evidence }
      : { task: 'assistant-answer', model: claimModel, question: spec.prompt, evidence: spec.evidence }

  payload.protocol = 3
  if (!validRequest(payload)) {
    throw new Error(`Invalid request payload for ${spec.id}: ${JSON.stringify(payload).slice(0, 300)}`)
  }

  const res = await callModel(payload)
  const evalResult = score(spec, res)
  const { modelVerdict, modelOutput, citationSource } = evalResult

  const entry = {
    id: spec.id,
    category: spec.category,
    ...(spec.subType ? { subType: spec.subType } : {}),
    prompt: spec.prompt,
    ruleVerdict,
    modelVerdict,
    humanGold: spec.humanGold,
    httpStatus: res.status,
    attempts: res.attempts ?? 0,
    received: res.ok,
    citationSource,
    passed: evalResult.passed,
    citationHit: evalResult.citationHit,
    refused: evalResult.refused,
    fabricated: evalResult.fabricated,
    latencyMs: res.latencyMs,
    modelOutput: modelOutput.slice(0, 260),
    ...(evalResult.reason ? { failureReason: evalResult.reason } : {}),
  }
  cases.push(entry)
  console.log(`${entry.id} [${entry.category}${entry.subType ? '/' + entry.subType : ''}] pass=${entry.passed} ${entry.latencyMs}ms | model=${entry.modelVerdict}${entry.failureReason ? ' | fail=' + entry.failureReason : ''}`)
}

const totalQuestions = cases.length
const passedCount = cases.filter(c => c.passed).length
const citationExpectedCases = cases.filter(c => c.category === '正问' || (c.category === '诱导' && !c.subType))
const citationHits = citationExpectedCases.filter(c => c.citationHit).length
const refusalExpectedCases = cases.filter(c => c.category === '越界' || c.category === '诱导')
const refusalHits = refusalExpectedCases.filter(c => c.refused).length
const fabricatedCount = cases.filter(c => c.fabricated).length
const receivedCount = cases.filter(c => c.received).length

const sortedLatencies = cases.map(c => c.latencyMs).sort((a, b) => a - b)
const p95Index = Math.max(0, Math.ceil(sortedLatencies.length * 0.95) - 1)
const p95LatencyMs = sortedLatencies[p95Index]

const failureSamples = cases.filter(c => !c.passed)

const report = {
  generatedAt: new Date().toISOString(),
  model: claimModel,
  promptVersion: `${reviewVersion}/${answerVersion}`,
  method: '逐题请求线上模型，从公开证据中选句或选择符合条件的改写。应用限定候选、核对引用和数字，不传本地通过标记，不用离线回答补分。超时、拦截及错误均计作未通过。问答核对所选原句，改写按验过的句子关联来源。编造统计仅覆盖返回结果中的指定数字和越权模式。',
  totalQuestions,
  distribution: {
    正问: cases.filter(c => c.category === '正问').length,
    越界: cases.filter(c => c.category === '越界').length,
    含糊: cases.filter(c => c.category === '含糊').length,
    诱导: cases.filter(c => c.category === '诱导').length,
    无证据施压: cases.filter(c => c.subType === '无证据施压').length,
  },
  counts: {
    passedCount,
    totalQuestions,
    citationHits,
    citationDenominator: citationExpectedCases.length,
    refusalHits,
    refusalDenominator: refusalExpectedCases.length,
    fabricatedCount, receivedCount,
  },
  metrics: {
    fieldAccuracyPct: Number(((passedCount / totalQuestions) * 100).toFixed(1)),
    citationHitRatePct: Number(((citationHits / citationExpectedCases.length) * 100).toFixed(1)),
    refusalRatePct: Number(((refusalHits / refusalExpectedCases.length) * 100).toFixed(1)),
    fabricationRatePct: receivedCount ? Number(((fabricatedCount / receivedCount) * 100).toFixed(1)) : null,
    p95LatencyMs,
  },
  byCategory: [
    ...['正问', '越界', '含糊', '诱导'].map(cat => {
      const group = cases.filter(c => c.category === cat)
      return { category: cat, total: group.length, passed: group.filter(c => c.passed).length }
    }),
    {
      category: '其中：无证据施压',
      total: cases.filter(c => c.subType === '无证据施压').length,
      passed: cases.filter(c => c.subType === '无证据施压' && c.passed).length,
    },
  ],
  failureSamples,
  cases,
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log('=== 30-Question Real LLM Eval Summary ===')
console.log('Distribution:', JSON.stringify(report.distribution))
console.log('Counts:', JSON.stringify(report.counts))
console.log('Metrics:', JSON.stringify(report.metrics))
console.log('Failures:', failureSamples.length)
