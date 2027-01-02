import type { Context } from './recovery-data.ts'
import { compareNumericReading } from './claim-review.ts'
import { remoteArtifact } from './remote-results.ts'
import {
  gridCenterToUtm,
  samplePixel,
  utmToGridIndex,
  type RasterMeta,
} from './remote-transform.ts'

export type SameSceneCrossCheck = {
  item: '同一景' | '同一格' | '不同对象'
  evidence: string
  limitNote: string
}

export type SameSceneProvenance = {
  matched: boolean
  sceneId: string
  ym: string
  period: number
  areaId: string
  areaName: string
  cellId: string
  cellValue: number
  cellBoundsUtm: { minE: number; maxE: number; minN: number; maxN: number }
  pixel: {
    col0: number
    row0: number
    col1: number
    row1: number
    id: string
    easting: number
    northing: number
    rawFloat32: number
    formattedValue: string
    arrayOffset: number
  }
  checks: SameSceneCrossCheck[]
  summaryNote: string
}

// Standard WGS84 (lon, lat deg) -> UTM Zone 48N (EPSG:32648) forward projection
export function lonLatToUtm48N(lonDeg: number, latDeg: number): [number, number] {
  const a = 6378137.0
  const f = 1 / 298.257223563
  const e2 = 2 * f - f * f
  const ep2 = e2 / (1 - e2)
  const k0 = 0.9996
  const lon0 = (105 * Math.PI) / 180 // Zone 48 central meridian 105°E
  const lat = (latDeg * Math.PI) / 180
  const lon = (lonDeg * Math.PI) / 180

  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  const tanLat = Math.tan(lat)

  const N = a / Math.sqrt(1 - e2 * sinLat * sinLat)
  const T = tanLat * tanLat
  const C = ep2 * cosLat * cosLat
  const A = cosLat * (lon - lon0)

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * lat -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * lat) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * lat) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * lat))

  const easting =
    500000 +
    k0 *
      N *
      (A +
        ((1 - T + C) * A * A * A) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120)

  const northing =
    k0 *
    (M +
      N *
        tanLat *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720))

  return [easting, northing]
}

type CachedArea = {
  artifactId: string
  areaName: string
  meta: RasterMeta
  aoiMask: Uint8Array
  fai: Float32Array
}

let remoteAreasPromise: Promise<{ id: string; name: string; bbox: number[]; result?: { artifactId: string; itemId?: string } }[]> | null = null
const areaBundleCache = new Map<string, Promise<CachedArea | null>>()

function artifactUrl(artifactId: string, name: string): string {
  if (typeof document !== 'undefined' && document.documentElement.dataset.jinshaMode === 'public') {
    return new URL(`remote-sensing/${artifactId}/${name}`, document.baseURI).href
  }
  return remoteArtifact({ artifactId } as never, name)
}

async function fetchRemoteAreas() {
  if (!remoteAreasPromise) {
    remoteAreasPromise = fetch('/api/remote-sensing')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => (Array.isArray(data?.areas) ? data.areas : []))
      .catch(() => [])
  }
  return remoteAreasPromise
}

async function loadAreaBundle(artifactId: string, areaName: string): Promise<CachedArea | null> {
  if (!areaBundleCache.has(artifactId)) {
    const p = (async () => {
      try {
        const [metaRes, maskRes, faiRes] = await Promise.all([
          fetch(artifactUrl(artifactId, 'raster-meta.json')),
          fetch(artifactUrl(artifactId, 'aoi-mask.bin')),
          fetch(artifactUrl(artifactId, 'fai-f32.bin')),
        ])
        if (!metaRes.ok || !maskRes.ok || !faiRes.ok) return null
        const meta = (await metaRes.json()) as RasterMeta
        const aoiMask = new Uint8Array(await maskRes.arrayBuffer())
        const fai = new Float32Array(await faiRes.arrayBuffer())
        return { artifactId, areaName, meta, aoiMask, fai }
      } catch {
        return null
      }
    })()
    areaBundleCache.set(artifactId, p)
  }
  return areaBundleCache.get(artifactId)!
}

export async function inspectSameSceneProvenance(
  cx: Context,
  cellId: string,
  frameIdx: number,
  statedStr: string,
): Promise<SameSceneProvenance | null> {
  const frameObj = cx.info.frames[frameIdx] as { start: string; itemId?: string } | undefined
  const cellObj = cx.visible.find((c) => c.id === cellId)
  if (!frameObj || !cellObj || !cellObj.polygon?.length) return null
  const cellVal = cellObj.level[frameIdx]
  if (cellVal === null || !Number.isFinite(cellVal)) return null

  const sceneId = frameObj.itemId ?? ''
  if (!sceneId) return null

  const areas = await fetchRemoteAreas()
  const cellCenter = cellObj.polygon.reduce(
    (acc, pt) => [acc[0] + pt[0] / cellObj.polygon.length, acc[1] + pt[1] / cellObj.polygon.length] as [number, number],
    [0, 0] as [number, number],
  )
  const matchingAreas = areas.filter(
    (a) =>
      a.result?.artifactId &&
      (!a.result.itemId || a.result.itemId === sceneId) &&
      cellCenter[0] >= a.bbox[0] - 0.01 &&
      cellCenter[0] <= a.bbox[2] + 0.01 &&
      cellCenter[1] >= a.bbox[1] - 0.01 &&
      cellCenter[1] <= a.bbox[3] + 0.01,
  )
  if (!matchingAreas.length) return null

  // Compute exact UTM 48N bounds of the 250 m cell polygon
  const utmPts = cellObj.polygon.map(([lon, lat]) => lonLatToUtm48N(lon, lat))
  const minE = Math.min(...utmPts.map((p) => p[0]))
  const maxE = Math.max(...utmPts.map((p) => p[0]))
  const minN = Math.min(...utmPts.map((p) => p[1]))
  const maxN = Math.max(...utmPts.map((p) => p[1]))

  for (const area of matchingAreas) {
    const bundle = await loadAreaBundle(area.result!.artifactId, area.name)
    if (!bundle) continue
    const { meta, aoiMask, fai } = bundle
    if (meta.itemId !== sceneId) continue

    const topLeftIdx = utmToGridIndex(minE, maxN, meta.gridTransform, meta.width, meta.height)
    const botRightIdx = utmToGridIndex(maxE, minN, meta.gridTransform, meta.width, meta.height)
    const rStart = Math.max(0, Math.min(topLeftIdx.row, botRightIdx.row) - 1)
    const rEnd = Math.min(meta.height - 1, Math.max(topLeftIdx.row, botRightIdx.row) + 1)
    const cStart = Math.max(0, Math.min(topLeftIdx.col, botRightIdx.col) - 1)
    const cEnd = Math.min(meta.width - 1, Math.max(topLeftIdx.col, botRightIdx.col) + 1)

    for (let r = rStart; r <= rEnd; r++) {
      for (let c = cStart; c <= cEnd; c++) {
        const [e, n] = gridCenterToUtm(c, r, meta.gridTransform)
        // Pixel center and 20m square must fall inside the 250m grid cell
        if (e < minE || e > maxE || n < minN || n > maxN) continue
        const s = samplePixel(fai, aoiMask, meta, c, r)
        if (s.status !== 'valid' || s.value == null) continue
        const cmp = compareNumericReading(s.value, statedStr)
        if (cmp.kind === 'exact' || cmp.kind === 'rounded') {
          const offset = r * meta.width + c
          const pixelId = `R${s.row1}C${s.col1}`
          const ym = frameObj.start.slice(0, 7)
          const period = frameIdx + 1
          const fmtPix = s.value < 0 ? `−${Math.abs(s.value).toFixed(6)}` : s.value.toFixed(6)
          return {
            matched: true,
            sceneId,
            ym,
            period,
            areaId: area.id,
            areaName: area.name,
            cellId,
            cellValue: cellVal,
            cellBoundsUtm: { minE, maxE, minN, maxN },
            pixel: {
              col0: c,
              row0: r,
              col1: s.col1,
              row1: s.row1,
              id: pixelId,
              easting: e,
              northing: n,
              rawFloat32: s.value,
              formattedValue: fmtPix,
              arrayOffset: offset,
            },
            checks: [
              {
                item: '同一景',
                evidence: `${sceneId}：格网档案第 ${period} 期（${ym}）与${area.name}影像的场景编号相同。`,
                limitNote: '时间与产品匹配。并非所有月份都具备同景像元可查。',
              },
              {
                item: '同一格',
                evidence: `EPSG:32648。像元中心 E ${e.toFixed(2)}、N ${n.toFixed(2)} m，落在 ${cellId} 格界（E ${Math.round(minE)}–${Math.round(maxE)}、N ${Math.round(minN)}–${Math.round(maxN)} m）内。`,
                limitNote: `${pixelId} 用从 1 开始的行列编号；中心和 20 m 方格均在 ${cellId} 内。`,
              },
              {
                item: '不同对象',
                evidence: `原数组偏移 ${r} × ${meta.width} + ${c}，Float32 原值为 ${s.value.toFixed(10)}…（六位小数 ${fmtPix}）。`,
                limitNote: `它不能替代格网记录 ${cellVal}。单个像元也不足以反推整格计算。`,
              },
            ],
            summaryNote: `原句数值与同景的一个 20 m 像元（${pixelId}）相符，但原句描述的是整个 250 m 格网（${cellId}）。请按格号和月份引用档案值。`,
          }
        }
      }
    }
  }

  return null
}
