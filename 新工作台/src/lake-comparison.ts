import type { Frame } from '../server/recovery-types.ts'

import { compareLakeYears, leaveOneMonthOut, type LakeComparisonCell, type LeaveOneMonthItem, type LakeYearComparison, type SampleGroupStat } from './lake-comparison-core.ts'
export { compareLakeYears, leaveOneMonthOut, type LakeComparisonCell, type LeaveOneMonthItem, type LakeYearComparison, type SampleGroupStat }

export type AnnualLakeStat = {
  year: number
  value: number | null
  coverage: number | null
  highCount: number
  validCount: number
  slots: number
  validMonths: number
  noData: boolean
  lowCoverage: boolean
}

function pctFromCounts(highCount: number, validCount: number): number | null {
  return validCount > 0 ? (highCount / validCount) * 100 : null
}

function isHigh(cell: LakeComparisonCell, value: number | null): boolean {
  return value != null && cell.high != null && value >= cell.high
}

export function annualLakeStats(cells: LakeComparisonCell[], frames: Frame[], years: number[]): AnnualLakeStat[] {
  return years.map((year) => {
    const indices = frames.flatMap((f, i) => (f.start.startsWith(String(year)) ? [i] : []))
    let validCount = 0
    let highCount = 0
    const monthsWithData = new Set<number>()

    for (const i of indices) {
      let frameHasValid = false
      for (const cell of cells) {
        const v = cell.level[i]
        if (v != null) {
          validCount++
          frameHasValid = true
          if (isHigh(cell, v)) highCount++
        }
      }
      if (frameHasValid) monthsWithData.add(Number(frames[i].start.slice(5, 7)))
    }

    const slots = cells.length * indices.length
    const validMonths = monthsWithData.size
    const noData = validCount === 0
    const lowCoverage = !noData && (validMonths < 6 || (slots > 0 && validCount / slots < 0.15))

    return {
      year,
      value: validCount > 0 ? (highCount / validCount) * 100 : null,
      coverage: slots > 0 ? (validCount / slots) * 100 : null,
      highCount,
      validCount,
      slots,
      validMonths,
      noData,
      lowCoverage,
    }
  })
}

export type ShoreComparisonSummary = {
  baseYear: number
  targetYear: number
  pairedCount: number
  pairedBaseMean: number | null
  pairedTargetMean: number | null
  annual: { year: number; mean: number | null; validCount: number; validMonths: number }[]
}

export function compareShoreNdvi(
  bank: { ndvi?: (number | null)[] }[],
  calendar: string[],
  baseYear: number,
  targetYear: number,
  years = Array.from({ length: 11 }, (_, i) => 2015 + i),
): ShoreComparisonSummary {
  const meanOf = (vals: number[]) => (vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null)
  const basePairedVals: number[] = []
  const targetPairedVals: number[] = []

  for (const cell of bank) {
    for (let i = 0; i < calendar.length; i++) {
      const ym = calendar[i]
      if (Number(ym.slice(0, 4)) !== baseYear) continue
      const j = calendar.indexOf(`${targetYear}${ym.slice(4)}`)
      if (j < 0) continue
      const left = cell.ndvi?.[i]
      const right = cell.ndvi?.[j]
      if (left != null && right != null) {
        basePairedVals.push(left)
        targetPairedVals.push(right)
      }
    }
  }

  const annual = years.map((year) => {
    const vals: number[] = []
    const months = new Set<string>()
    for (let i = 0; i < calendar.length; i++) {
      const ym = calendar[i]
      if (!ym.startsWith(String(year))) continue
      for (const cell of bank) {
        const v = cell.ndvi?.[i]
        if (v != null) {
          vals.push(v)
          months.add(ym)
        }
      }
    }
    return { year, mean: meanOf(vals), validCount: vals.length, validMonths: months.size }
  })

  return {
    baseYear,
    targetYear,
    pairedCount: basePairedVals.length,
    pairedBaseMean: meanOf(basePairedVals),
    pairedTargetMean: meanOf(targetPairedVals),
    annual,
  }
}
