/**
 * Pure UTM Zone 48N (EPSG:32648) coordinate, pixel sampling, scalebar, and color-ramp
 * utilities shared between runtime Canvas rendering and coordinate regression checks.
 */

export type RemoteIndexName = 'FAI' | 'NDVI' | 'MNDWI'

export type RasterTransform = [number, number, number, number, number, number]

export type RasterMeta = {
  artifactId: string
  areaName: string
  siteId: string
  itemId: string
  observedAt: string
  crs: string
  nodata: number
  width: number
  height: number
  gridTransform: RasterTransform
  aoiMask: { file: string; aoiPixels: number; bytes: number }
  tci: {
    file: string
    width: number
    height: number
    gsd: number
    crs: string
    transform: RasterTransform
    sha256_planar_uint8: string
  }
  eoxReference: {
    file: string
    width: number
    height: number
    year: number
    gridToEOX: [number, number, number, number, number, number]
    maxErrIn20mPx: number
    attribution: string
    license: string
  }
}

export type ViewTransform = {
  centerE: number
  centerN: number
  metersPerCssPx: number
  cssW: number
  cssH: number
}

export function createFitViewTransform(
  meta: Pick<RasterMeta, 'width' | 'height' | 'gridTransform'>,
  cssW: number,
  cssH: number,
  paddingFactor = 1.06
): ViewTransform {
  const [a, , ox, , e, oy] = meta.gridTransform
  const minE = ox
  const maxE = ox + a * meta.width
  const maxN = oy
  const minN = oy + e * meta.height
  const spanE = Math.abs(maxE - minE) * paddingFactor
  const spanN = Math.abs(maxN - minN) * paddingFactor
  const safeW = Math.max(1, cssW)
  const safeH = Math.max(1, cssH)
  const metersPerCssPx = Math.max(spanE / safeW, spanN / safeH)
  return {
    centerE: (minE + maxE) / 2,
    centerN: (minN + maxN) / 2,
    metersPerCssPx,
    cssW: safeW,
    cssH: safeH,
  }
}

export function utmToScreen(E: number, N: number, vt: ViewTransform): [number, number] {
  return [
    vt.cssW / 2 + (E - vt.centerE) / vt.metersPerCssPx,
    vt.cssH / 2 - (N - vt.centerN) / vt.metersPerCssPx,
  ]
}

export function screenToUtm(sx: number, sy: number, vt: ViewTransform): [number, number] {
  return [
    vt.centerE + (sx - vt.cssW / 2) * vt.metersPerCssPx,
    vt.centerN - (sy - vt.cssH / 2) * vt.metersPerCssPx,
  ]
}

export function gridCenterToUtm(col0: number, row0: number, gt: RasterTransform): [number, number] {
  const [a, b, ox, d, e, oy] = gt
  const cx = col0 + 0.5
  const cy = row0 + 0.5
  return [ox + a * cx + b * cy, oy + d * cx + e * cy]
}

export function utmToGridFrac(E: number, N: number, gt: RasterTransform): [number, number] {
  const [a, b, ox, d, e, oy] = gt
  const dx = E - ox
  const dy = N - oy
  const det = a * e - b * d
  if (Math.abs(det) < 1e-12) return [0, 0]
  return [(e * dx - b * dy) / det, (-d * dx + a * dy) / det]
}

export function utmToGridIndex(E: number, N: number, gt: RasterTransform, width: number, height: number): { col: number; row: number; inBounds: boolean } {
  const [fx, fy] = utmToGridFrac(E, N, gt)
  const col = Math.floor(fx)
  const row = Math.floor(fy)
  return {
    col,
    row,
    inBounds: col >= 0 && col < width && row >= 0 && row < height,
  }
}

export function rasterScreenRect(
  width: number,
  height: number,
  gt: RasterTransform,
  vt: ViewTransform
): { x: number; y: number; w: number; h: number } {
  const [a, , ox, , e, oy] = gt
  const leftE = ox
  const topN = oy
  const rightE = ox + a * width
  const bottomN = oy + e * height
  const [x0, y0] = utmToScreen(leftE, topN, vt)
  const [x1, y1] = utmToScreen(rightE, bottomN, vt)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export type PixelStatus = 'valid' | 'missing_in_aoi' | 'outside_aoi'

export type PixelSample = {
  col: number
  row: number
  row1: number
  col1: number
  E: number
  N: number
  status: PixelStatus
  statusLabel: string
  value: number | null
}

export function samplePixel(
  f32: Float32Array,
  aoiMask: Uint8Array,
  meta: Pick<RasterMeta, 'width' | 'height' | 'gridTransform' | 'nodata'>,
  col: number,
  row: number
): PixelSample {
  const { width, height, gridTransform, nodata } = meta
  const [E, N] = gridCenterToUtm(col, row, gridTransform)
  if (col < 0 || col >= width || row < 0 || row >= height) {
    return { col, row, row1: row + 1, col1: col + 1, E, N, status: 'outside_aoi', statusLabel: '样区外', value: null }
  }
  const idx = row * width + col
  const inside = aoiMask[idx] === 1
  if (!inside) {
    return { col, row, row1: row + 1, col1: col + 1, E, N, status: 'outside_aoi', statusLabel: '样区外', value: null }
  }
  const val = f32[idx]
  if (!Number.isFinite(val) || Math.abs(val - nodata) < 1e-3) {
    return { col, row, row1: row + 1, col1: col + 1, E, N, status: 'missing_in_aoi', statusLabel: '样区内缺测（不补零）', value: null }
  }
  return { col, row, row1: row + 1, col1: col + 1, E, N, status: 'valid', statusLabel: '有效', value: val }
}

export type ScaleBarInfo = {
  meters: number
  widthPx: number
  label: string
}

export function computeScaleBar(metersPerCssPx: number, maxWidthPx = 112): ScaleBarInfo {
  const targetM = metersPerCssPx * maxWidthPx
  const exp = Math.floor(Math.log10(Math.max(1, targetM)))
  const base = 10 ** exp
  const candidates = [5 * base, 2 * base, base, 0.5 * base, 0.2 * base, 0.1 * base]
  const meters = candidates.find((c) => c <= targetM && c >= 10) ?? Math.max(10, Math.round(targetM))
  return {
    meters,
    widthPx: meters / metersPerCssPx,
    label: meters >= 1000 ? `${Number((meters / 1000).toFixed(2))} km` : `${Math.round(meters)} m`,
  }
}

export const INDEX_RAMP_INFO: Record<RemoteIndexName, {
  label: string
  unit: string
  domain: [number, number]
  legendNote: string
  purpose: string
  stops: [number, number, number][]
}> = {
  FAI: {
    label: '浮游藻类指数 FAI',
    unit: '无量纲',
    domain: [-0.02, 0.02],
    legendNote: '固定色标 −0.020 ～ +0.020（越界饱和不裁断读数）',
    purpose: '识别水面高浮游藻信号与岸边漂浮物，须结合真彩与云掩膜判断，不直接等价断面水质类别。',
    stops: [
      [22, 85, 116],   // #165574
      [83, 157, 174],  // #539dae
      [236, 242, 223], // #ecf2df
      [242, 172, 98],  // #f2ac62
      [179, 59, 32],   // #b33b20
    ],
  },
  MNDWI: {
    label: '改进归一化水体指数 MNDWI',
    unit: '无量纲',
    domain: [-0.6, 0.8],
    legendNote: '固定色标 −0.60 ～ +0.80（正值偏向开放水体）',
    purpose: '区分开放水域与岸线湿地、淤泥、云影混合边界，用于核验是否真的落在水面上。',
    stops: [
      [140, 98, 57],   // #8c6239
      [214, 197, 163], // #d6c5a3
      [232, 241, 242], // #e8f1f2
      [77, 166, 196],  // #4da6c4
      [12, 79, 120],   // #0c4f78
    ],
  },
  NDVI: {
    label: '归一化植被指数 NDVI',
    unit: '无量纲',
    domain: [-0.4, 0.8],
    legendNote: '固定色标 −0.40 ～ +0.80（正值越高叶绿素响应越强）',
    purpose: '识别岸线挺水植物、湿地植被与近岸浓密藻垫，不能单独替代表层水华或流域水质评价。',
    stops: [
      [122, 84, 56],   // #7a5438
      [212, 184, 114], // #d4b872
      [230, 236, 210], // #e6ecd2
      [95, 163, 100],  // #5fa364
      [18, 92, 58],    // #125c3a
    ],
  },
}

export function colorForIndexValue(
  index: RemoteIndexName,
  val: number,
  domainOverride?: [number, number]
): [number, number, number] {
  const stops = INDEX_RAMP_INFO[index].stops
  const [lo, hi] = domainOverride ?? INDEX_RAMP_INFO[index].domain
  const span = Math.abs(hi - lo) > 1e-9 ? hi - lo : 1
  const t = Math.max(0, Math.min(1, (val - lo) / span)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(t))
  const frac = t - i
  const c0 = stops[i]
  const c1 = stops[i + 1]
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * frac),
    Math.round(c0[1] + (c1[1] - c0[1]) * frac),
    Math.round(c0[2] + (c1[2] - c0[2]) * frac),
  ]
}
