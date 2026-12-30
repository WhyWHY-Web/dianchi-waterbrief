import type { Frame } from '../server/recovery-types.ts'

export type LakeComparisonCell = {
  id: string
  high?: number | null
  level: (number | null)[]
}

export type SampleGroupStat = {
  highCount: number
  validCount: number
  rate: number | null
}

export type LakeYearComparison = {
  baseYear: number
  targetYear: number
  allValid: {
    base: SampleGroupStat
    target: SampleGroupStat
    diffPp: number | null
  }
  paired: {
    commonCount: number
    baseHigh: number
    targetHigh: number
    baseRate: number | null
    targetRate: number | null
    diffPp: number | null
  }
  uniqueOnly: {
    baseOnlyHigh: number
    baseOnlyCount: number
    targetOnlyHigh: number
    targetOnlyCount: number
  }
  directionReversed: boolean
  zeroIntersection: boolean
}

export type LeaveOneMonthItem = {
  month: number
  commonCount: number
  baseHigh: number
  targetHigh: number
  baseRate: number | null
  targetRate: number | null
  diffPp: number | null
  flipsDirection: boolean
}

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

function diffPercentagePoints(baseHigh: number, baseValid: number, targetHigh: number, targetValid: number): number | null {
  if (baseValid <= 0 || targetValid <= 0) return null
  return (targetHigh / targetValid - baseHigh / baseValid) * 100
}

function isHigh(cell: LakeComparisonCell, value: number | null): boolean {
  return value != null && cell.high != null && value >= cell.high
}

export function compareLakeYears(
  cells: LakeComparisonCell[],
  frames: Frame[],
  baseYear: number,
  targetYear: number,
): LakeYearComparison {
  const baseByMonth = new Map<number, number>()
  const targetByMonth = new Map<number, number>()

  for (let i = 0; i < frames.length; i++) {
    const start = frames[i].start
    const y = Number(start.slice(0, 4))
    const m = Number(start.slice(5, 7))
    if (y === baseYear) baseByMonth.set(m, i)
    if (y === targetYear) targetByMonth.set(m, i)
  }

  let baseAllHigh = 0
  let baseAllValid = 0
  let targetAllHigh = 0
  let targetAllValid = 0

  let commonCount = 0
  let pairedBaseHigh = 0
  let pairedTargetHigh = 0
  let baseOnlyHigh = 0
  let baseOnlyCount = 0
  let targetOnlyHigh = 0
  let targetOnlyCount = 0

  for (const cell of cells) {
    for (let m = 1; m <= 12; m++) {
      const ib = baseByMonth.get(m)
      const it = targetByMonth.get(m)
      const vb = ib !== undefined ? cell.level[ib] : null
      const vt = it !== undefined ? cell.level[it] : null

      if (vb != null) {
        baseAllValid++
        if (isHigh(cell, vb)) baseAllHigh++
      }
      if (vt != null) {
        targetAllValid++
        if (isHigh(cell, vt)) targetAllHigh++
      }

      if (vb != null && vt != null) {
        commonCount++
        if (isHigh(cell, vb)) pairedBaseHigh++
        if (isHigh(cell, vt)) pairedTargetHigh++
      } else if (vb != null) {
        baseOnlyCount++
        if (isHigh(cell, vb)) baseOnlyHigh++
      } else if (vt != null) {
        targetOnlyCount++
        if (isHigh(cell, vt)) targetOnlyHigh++
      }
    }
  }

  const allDiff = diffPercentagePoints(baseAllHigh, baseAllValid, targetAllHigh, targetAllValid)
  const pairedDiff = diffPercentagePoints(pairedBaseHigh, commonCount, pairedTargetHigh, commonCount)

  const directionReversed =
    allDiff !== null &&
    pairedDiff !== null &&
    Math.abs(allDiff) > 1e-12 &&
    Math.abs(pairedDiff) > 1e-12 &&
    Math.sign(allDiff) !== Math.sign(pairedDiff)

  return {
    baseYear,
    targetYear,
    allValid: {
      base: { highCount: baseAllHigh, validCount: baseAllValid, rate: pctFromCounts(baseAllHigh, baseAllValid) },
      target: { highCount: targetAllHigh, validCount: targetAllValid, rate: pctFromCounts(targetAllHigh, targetAllValid) },
      diffPp: allDiff,
    },
    paired: {
      commonCount,
      baseHigh: pairedBaseHigh,
      targetHigh: pairedTargetHigh,
      baseRate: pctFromCounts(pairedBaseHigh, commonCount),
      targetRate: pctFromCounts(pairedTargetHigh, commonCount),
      diffPp: pairedDiff,
    },
    uniqueOnly: {
      baseOnlyHigh,
      baseOnlyCount,
      targetOnlyHigh,
      targetOnlyCount,
    },
    directionReversed,
    zeroIntersection: commonCount === 0,
  }
}

export function leaveOneMonthOut(
  cells: LakeComparisonCell[],
  frames: Frame[],
  baseYear: number,
  targetYear: number,
): LeaveOneMonthItem[] {
  const full = compareLakeYears(cells, frames, baseYear, targetYear)
  const baseSign = full.paired.diffPp === null ? 0 : Math.sign(full.paired.diffPp)
  const baseByMonth = new Map<number, number>()
  const targetByMonth = new Map<number, number>()

  for (let i = 0; i < frames.length; i++) {
    const start = frames[i].start
    const y = Number(start.slice(0, 4))
    const m = Number(start.slice(5, 7))
    if (y === baseYear) baseByMonth.set(m, i)
    if (y === targetYear) targetByMonth.set(m, i)
  }

  const results: LeaveOneMonthItem[] = []
  for (let omit = 1; omit <= 12; omit++) {
    let commonCount = 0
    let baseHigh = 0
    let targetHigh = 0

    for (const cell of cells) {
      for (let m = 1; m <= 12; m++) {
        if (m === omit) continue
        const ib = baseByMonth.get(m)
        const it = targetByMonth.get(m)
        const vb = ib !== undefined ? cell.level[ib] : null
        const vt = it !== undefined ? cell.level[it] : null
        if (vb != null && vt != null) {
          commonCount++
          if (isHigh(cell, vb)) baseHigh++
          if (isHigh(cell, vt)) targetHigh++
        }
      }
    }

    const diffPp = diffPercentagePoints(baseHigh, commonCount, targetHigh, commonCount)
    const flipsDirection =
      baseSign !== 0 && diffPp !== null && Math.abs(diffPp) > 1e-12 && Math.sign(diffPp) !== baseSign

    results.push({
      month: omit,
      commonCount,
      baseHigh,
      targetHigh,
      baseRate: pctFromCounts(baseHigh, commonCount),
      targetRate: pctFromCounts(targetHigh, commonCount),
      diffPp,
      flipsDirection,
    })
  }
  return results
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
