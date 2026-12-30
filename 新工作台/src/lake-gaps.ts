import type { Frame, ResultCell } from '../server/recovery-types.ts'

export type LakeGapCode = 'noScene' | 'cloudShadowSnow' | 'lowCoverage' | 'noValidReflectance' | 'unknown'

export const LAKE_GAP_LABELS: Record<LakeGapCode, string> = {
  noScene: '无入选影像',
  cloudShadowSnow: '云、阴影或雪掩膜',
  lowCoverage: '有效覆盖不足',
  noValidReflectance: '无有效反射率',
  unknown: '缺测',
}

type CellWithGaps = Pick<ResultCell, 'level'> & { gaps?: (string | null)[] }

function normalizeGapCode(raw: string | null | undefined): LakeGapCode {
  if (raw === 'noScene' || raw === 'cloudShadowSnow' || raw === 'lowCoverage' || raw === 'noValidReflectance') {
    return raw
  }
  return 'unknown'
}

export type FrameGapSummary = {
  validCount: number
  totalMissing: number
  knownTotal: number
  counts: Record<LakeGapCode, number>
  breakdownText: string
  summaryText: string
}

export function summarizeFrameGaps(cells: CellWithGaps[], frameIndex: number): FrameGapSummary {
  const counts: Record<LakeGapCode, number> = {
    noScene: 0,
    cloudShadowSnow: 0,
    lowCoverage: 0,
    noValidReflectance: 0,
    unknown: 0,
  }
  let validCount = 0
  let totalMissing = 0

  for (const cell of cells) {
    const value = cell.level[frameIndex]
    if (value != null) {
      validCount++
    } else {
      totalMissing++
      const code = normalizeGapCode(cell.gaps?.[frameIndex])
      counts[code]++
    }
  }

  const knownTotal = totalMissing - counts.unknown
  const parts = (['noScene', 'cloudShadowSnow', 'lowCoverage', 'noValidReflectance'] as const)
    .filter((code) => counts[code] > 0)
    .map((code) => `${LAKE_GAP_LABELS[code]} ${counts[code]}`)

  if (counts.unknown > 0 && parts.length > 0) {
    parts.push(`原因待查 ${counts.unknown}`)
  }

  const breakdownText = parts.join('、')
  const summaryText =
    totalMissing === 0
      ? '0 格缺测'
      : knownTotal > 0
        ? `${totalMissing} 格缺测（${breakdownText}）`
        : `${totalMissing} 格缺测`

  return { validCount, totalMissing, knownTotal, counts, breakdownText, summaryText }
}

export type BatchGapSummary = {
  totalSlots: number
  validSlots: number
  missingSlots: number
  knownTotal: number
  counts: Record<LakeGapCode, number>
  firstValidMonth: string | null
  breakdownText: string
}

export function summarizeBatchGaps(cells: CellWithGaps[], frames: Frame[]): BatchGapSummary {
  const counts: Record<LakeGapCode, number> = {
    noScene: 0,
    cloudShadowSnow: 0,
    lowCoverage: 0,
    noValidReflectance: 0,
    unknown: 0,
  }
  let validSlots = 0
  let missingSlots = 0
  let firstValidIdx = -1

  for (let i = 0; i < frames.length; i++) {
    for (const cell of cells) {
      const value = cell.level[i]
      if (value != null) {
        validSlots++
        if (firstValidIdx < 0) firstValidIdx = i
      } else {
        missingSlots++
        counts[normalizeGapCode(cell.gaps?.[i])]++
      }
    }
  }

  const knownTotal = missingSlots - counts.unknown
  const breakdownText = (['noScene', 'cloudShadowSnow', 'lowCoverage', 'noValidReflectance'] as const)
    .filter((code) => counts[code] > 0)
    .map((code) => `${LAKE_GAP_LABELS[code]} ${counts[code].toLocaleString('en-US')}`)
    .join('、')

  return {
    totalSlots: cells.length * frames.length,
    validSlots,
    missingSlots,
    knownTotal,
    counts,
    firstValidMonth: firstValidIdx >= 0 ? frames[firstValidIdx].start.slice(0, 7) : null,
    breakdownText,
  }
}
