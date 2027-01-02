import type { Context } from './recovery-data.ts'
import { buildSafeRevisedDraft, reviewedText, type ClaimRow, type ClaimState, type Verdict, type ZoneCheck } from './claim-review.ts'
import { isDemoClaims, isDemoLedger } from './demo-seed.ts'
import type { LakeAiOverlay } from './lake-claim-ai.ts'
import type { MeetingState } from './meeting-state.ts'

export type UiRiskCategory = '事实冲突' | '推理越界' | '待补证' | '相符' | '范围说明' | '待核源'

export type ClaimMatch =
  | {
      kind: 'match' | 'conflict'
      evidenceId: string
      field: string
      sourceValue: string | number
      statedValue: string | number
      precision?: number
    }
  | {
      kind: 'missing' | 'overreach' | 'qualifier'
      reason: string
      needs: string[]
    }

export type CitationKey =
  | {
      type: 'grid'
      run: string
      metric: string
      cell: string
      ym: string
      frame: number
      value: number | null
      aggregation: string
      resolutionM: number
    }
  | {
      type: 'monthly'
      docId: string
      ym: string
      zone: string
      field: string
      value: string
      publishedAt: string
      printPage: string
      pdfPage: string
      section: string
      href: string
    }

export type EvidenceIdentity = {
  draftVersion: number
  span: [number, number]
  runId: string
  ym: string
  zone: string
  metric: string
  objectKind: 'grid_250m' | 'pixel_20m' | 'monthly_report' | 'batch'
  objectId: string
  sourceType: 'rule' | 'ai' | 'conflict'
  sceneId?: string
  reportPageRef?: string
}

export type PreviousRevisionInfo = {
  draft: string
  version: number
  whyWrong: string
  revisedAt: string
}

export type SnapshotClaim = {
  id: string
  sentence: number
  span: [number, number]
  original: string
  verdict: Verdict
  uiCategory: UiRiskCategory
  match: ClaimMatch
  refs: CitationKey[]
  zoneChecks?: ZoneCheck[]
  identity: EvidenceIdentity
  aiIncrement?: string
  suggestion: string
  decision: string
  reason: string
  reviewer: string
  decidedAt: string
  gaps: string[]
}

export type AiConflictSummary = {
  index: number
  sentence: number
  quote: string
  ruleVerdict: Verdict
  aiVerdict: Verdict
  aiReason: string
  choice?: 'rule' | 'ai'
}

export type ReviewSnapshot = {
  draftId: string
  revision: number
  sourceHash: string
  run: string
  status: 'draft' | 'reviewed' | 'issued'
  signoffStatus: 'unsigned' | 'reviewed' | 'issued'
  isDemo: boolean
  previousRevision?: PreviousRevisionInfo
  claims: SnapshotClaim[]
  allCitations: { code: string; key: CitationKey; text: string }[]
  revisedBrief: string
  generatedAt: string
  aiConflicts?: AiConflictSummary[]
}

export function inferUiCategory(row: ClaimRow): UiRiskCategory {
  if (row.uiCategory) return row.uiCategory
  if (row.verdict === '待核源') return '待核源'
  if (row.verdict === '矛盾') return '事实冲突'
  if (row.verdict === '支持') {
    return row.understanding.claim === 'boundary_caution' ? '范围说明' : '相符'
  }
  if (
    row.lakeRisks?.some((r) => r === 'cause' || r === 'quality' || r === 'scope' || r === 'continuity') ||
    ['causal', 'extent_overclaim', 'unit_overclaim', 'stable_after_reach', 'complete_recovery'].includes(row.understanding.claim)
  ) {
    return '推理越界'
  }
  return '待补证'
}

export function inferClaimMatch(row: ClaimRow): ClaimMatch {
  if (row.match) return row.match
  if (row.verdict === '支持') {
    return {
      kind: 'match',
      evidenceId: row.refs[0]?.id ?? 'batch',
      field: row.understanding.claim,
      sourceValue: row.refs[0]?.value ?? row.text,
      statedValue: row.text,
    }
  }
  if (row.verdict === '矛盾') {
    return {
      kind: 'conflict',
      evidenceId: row.refs[0]?.id ?? 'conflict',
      field: row.understanding.claim,
      sourceValue: row.suggestion || row.gaps[0] || '与原件不符',
      statedValue: row.text,
    }
  }
  const ui = inferUiCategory(row)
  return {
    kind: ui === '推理越界' ? 'overreach' : 'missing',
    reason: row.gaps[0] || '待补充同格、同期或同口径原始证据',
    needs: row.missingFields?.length ? row.missingFields : row.nextStep ? [row.nextStep] : ['请补充可核对的月份、范围或实测出处'],
  }
}

export function citationKeyId(k: CitationKey): string {
  if (k.type === 'grid') return `grid:${k.run}:${k.metric}:${k.cell}:${k.ym}`
  return `monthly:${k.ym}:${k.zone}:${k.field}`
}

export function formatCitationKey(k: CitationKey): string {
  if (k.type === 'grid') {
    const valStr = k.value === null ? '缺测（保留空值，不填零）' : `${k.metric} 原值 ${k.value}`
    return `卫星格网 ${k.cell}（${k.ym} · 第 ${k.frame + 1} 期 · ${k.resolutionM} m ${k.aggregation}）${valStr}`
  }
  const pageInfo = [k.printPage, k.pdfPage, k.section].filter(Boolean).join(' · ')
  return `生态环境部 ${k.ym} 全国地表水水质月报（${k.publishedAt} 发布${pageInfo ? ' · ' + pageInfo : ''}）：${k.zone}${k.field}为「${k.value}」`
}

export function extractEvidenceIdentity(
  cx: Context,
  row: ClaimRow,
  draftVersion: number,
  refs: CitationKey[],
  aiOverlay?: LakeAiOverlay,
): EvidenceIdentity {
  const gridRef = refs.find((r): r is Extract<CitationKey, { type: 'grid' }> => r.type === 'grid')
  const monthlyRef = refs.find((r): r is Extract<CitationKey, { type: 'monthly' }> => r.type === 'monthly')
  const frameObj = gridRef ? cx.info.frames[gridRef.frame] : undefined
  const sceneId = frameObj && 'itemId' in frameObj ? String((frameObj as { itemId?: string }).itemId ?? '') : undefined
  const sourceType: EvidenceIdentity['sourceType'] =
    aiOverlay?.parseSource === '解析不一致'
      ? 'conflict'
      : aiOverlay?.parseSource === 'AI 解析'
        ? 'ai'
        : 'rule'

  if (gridRef) {
    const cellObj = cx.visible.find((c) => c.id === gridRef.cell) as { sector?: string } | undefined
    return {
      draftVersion,
      span: [row.start, row.end],
      runId: cx.info.runId,
      ym: gridRef.ym,
      zone: cellObj?.sector === 'caohai' ? '草海' : cellObj?.sector === 'waihai_north' ? '外海北岸' : '滇池研究格网',
      metric: gridRef.metric,
      objectKind: 'grid_250m',
      objectId: gridRef.cell,
      sourceType,
      ...(sceneId ? { sceneId } : {}),
    }
  }
  if (monthlyRef) {
    return {
      draftVersion,
      span: [row.start, row.end],
      runId: cx.info.runId,
      ym: monthlyRef.ym,
      zone: monthlyRef.zone,
      metric: monthlyRef.field,
      objectKind: 'monthly_report',
      objectId: `${monthlyRef.docId}:${monthlyRef.zone}`,
      sourceType,
      reportPageRef: [monthlyRef.printPage, monthlyRef.pdfPage, monthlyRef.section].filter(Boolean).join(' / '),
    }
  }
  return {
    draftVersion,
    span: [row.start, row.end],
    runId: cx.info.runId,
    ym: row.period || `${cx.info.event.start.slice(0, 7)}..${cx.info.event.end.slice(0, 7)}`,
    zone: row.subject || cx.info.name,
    metric: String(cx.info.spec.index),
    objectKind: 'batch',
    objectId: row.understanding.cells[0] ?? cx.info.runId.slice(0, 12),
    sourceType,
  }
}

export type BuildSnapshotOptions = {
  previousRevision?: PreviousRevisionInfo
  aiOverlays?: Record<number, LakeAiOverlay>
  conflictChoices?: Record<number, 'rule' | 'ai'>
}

export function buildReviewSnapshot(
  cx: Context,
  stateOrClaims: MeetingState | ClaimState,
  sourceHash = '',
  aiConflicts?: AiConflictSummary[],
  options?: BuildSnapshotOptions,
): ReviewSnapshot {
  const isMeeting = 'claims' in stateOrClaims
  const claimsState = isMeeting ? stateOrClaims.claims : stateOrClaims
  const revision = isMeeting ? stateOrClaims.revision : claimsState.version
  const issued = isMeeting ? stateOrClaims.issued : ''
  const isDemo = isMeeting
    ? isDemoClaims(claimsState) || isDemoLedger(stateOrClaims.ledger)
    : isDemoClaims(claimsState)
  const rows = claimsState.rows ?? []
  const allReviewed = rows.length > 0 && rows.every((r) => Boolean(r.decidedAt))
  const status: ReviewSnapshot['status'] = issued ? 'issued' : allReviewed ? 'reviewed' : 'draft'
  const signoffStatus: ReviewSnapshot['signoffStatus'] = issued ? 'issued' : allReviewed ? 'reviewed' : 'unsigned'

  const citeMap = new Map<string, CitationKey>()
  const snapshotClaims: SnapshotClaim[] = rows.map((row, idx) => {
    const refs: CitationKey[] = [...(row.citationKeys ?? [])]
    if (!refs.length && row.refs.length > 0 && row.understanding.scope === 'cell') {
      const top = row.refs[0]
      const frameObj = cx.info.frames[top.frame]
      const cellObj = cx.visible.find((c) => c.id === top.cell)
      if (frameObj && cellObj) {
        refs.push({
          type: 'grid',
          run: cx.info.runId,
          metric: String(cx.info.spec.index),
          cell: top.cell,
          ym: frameObj.start.slice(0, 7),
          frame: top.frame,
          value: cellObj.level[top.frame] ?? null,
          aggregation: '有效面积加权',
          resolutionM: 250,
        })
      }
    }
    for (const k of refs) {
      const key = citationKeyId(k)
      if (!citeMap.has(key)) citeMap.set(key, k)
    }
    const aiOv = options?.aiOverlays?.[idx]
    const identity = extractEvidenceIdentity(cx, row, claimsState.version, refs, aiOv)
    const aiIncrement = aiOv && aiOv.aiVerdict !== row.verdict
      ? `${aiOv.quote} → ${aiOv.aiVerdict}：${aiOv.aiReason}`
      : undefined
    return {
      id: `c-${claimsState.version}-${idx + 1}-${row.start}`,
      sentence: row.sentence,
      span: [row.start, row.end],
      original: row.text,
      verdict: row.verdict,
      uiCategory: inferUiCategory(row),
      match: inferClaimMatch(row),
      refs,
      ...(row.zoneChecks?.length ? { zoneChecks: row.zoneChecks } : {}),
      identity,
      ...(aiIncrement ? { aiIncrement } : {}),
      suggestion: row.replacement.trim() || row.suggestion || '',
      decision: row.decision,
      reason: row.reason,
      reviewer: row.reviewer,
      decidedAt: row.decidedAt,
      gaps: row.gaps,
    }
  })

  const allCitations = Array.from(citeMap.values()).map((key, idx) => ({
    code: `E${idx + 1}`,
    key,
    text: formatCitationKey(key),
  }))

  const hasUnresolvedConflict = Boolean(aiConflicts?.some((c) => !c.choice))
  const safe = buildSafeRevisedDraft(cx, rows)
  const revisedBrief = hasUnresolvedConflict
    ? ''
    : status === 'issued'
      ? reviewedText(claimsState)
      : safe.ready
        ? safe.text
        : ''

  return {
    draftId: `${cx.info.runId}:v${revision}:${claimsState.checkedAt || 'unchecked'}`,
    revision,
    sourceHash,
    run: cx.info.runId,
    status,
    signoffStatus,
    isDemo,
    ...(options?.previousRevision ? { previousRevision: options.previousRevision } : {}),
    claims: snapshotClaims,
    allCitations,
    revisedBrief,
    generatedAt: claimsState.checkedAt || new Date().toISOString(),
    ...(aiConflicts?.length ? { aiConflicts } : {}),
  }
}
