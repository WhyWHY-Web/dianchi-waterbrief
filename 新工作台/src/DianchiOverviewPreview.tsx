import { useEffect, useMemo, useState } from 'react'
import type { FeatureCollection } from 'geojson'
import { loadWaterReference } from './nearby-assets.ts'
import type { LakeCell } from './Meeting.tsx'

type Props = {
  cells?: LakeCell[]
  highlightedCellId?: string | null
  onOpen3D: () => void
}

const LANDMARKS = [
  { name: '西山', lon: 102.625, lat: 24.948, kind: 'place' as const },
  { name: '斗南湿地', lon: 102.774, lat: 24.892, kind: 'place' as const },
  { name: '捞鱼河口', lon: 102.774, lat: 24.812, kind: 'place' as const },
  { name: '滇池', lon: 102.705, lat: 24.828, kind: 'lake' as const },
]

export default function DianchiOverviewPreview({ cells = [], highlightedCellId, onOpen3D }: Props) {
  const [waterGeo, setWaterGeo] = useState<FeatureCollection | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    void loadWaterReference(ctrl.signal)
      .then((geo) => {
        if (!ctrl.signal.aborted && geo) setWaterGeo(geo)
      })
      .catch(() => {})
    return () => ctrl.abort()
  }, [])

  const view = useMemo(() => {
    // Frame the full Dianchi lake from Caohai north to Kunyang south
    const minLon = 102.56
    const maxLon = 102.83
    const minLat = 24.65
    const maxLat = 25.03
    const W = 560
    const H = 640
    const proj = (lon: number, lat: number): [number, number] => [
      ((lon - minLon) / (maxLon - minLon)) * W,
      ((maxLat - lat) / (maxLat - minLat)) * H,
    ]
    return { W, H, proj }
  }, [])

  const focusCell = useMemo(
    () => (highlightedCellId ? cells.find((c) => c.id === highlightedCellId) : undefined) ?? cells[0],
    [cells, highlightedCellId],
  )

  const focusCenter = useMemo(() => {
    if (!focusCell?.polygon?.length) return view.proj(102.646, 24.992)
    const sx = focusCell.polygon.reduce((s, p) => s + p[0], 0) / focusCell.polygon.length
    const sy = focusCell.polygon.reduce((s, p) => s + p[1], 0) / focusCell.polygon.length
    return view.proj(sx, sy)
  }, [focusCell, view])

  const waterPaths = useMemo(() => {
    if (!waterGeo?.features?.length) return []
    const paths: string[] = []
    for (const f of waterGeo.features) {
      if (f.geometry.type === 'Polygon') {
        const rings = f.geometry.coordinates as [number, number][][]
        paths.push(
          rings
            .map((ring) =>
              'M' + ring.map((pt) => { const [x, y] = view.proj(pt[0], pt[1]); return `${x.toFixed(1)},${y.toFixed(1)}` }).join('L') + 'Z'
            )
            .join(' '),
        )
      } else if (f.geometry.type === 'MultiPolygon') {
        const polys = f.geometry.coordinates as [number, number][][][]
        for (const poly of polys) {
          paths.push(
            poly
              .map((ring) =>
                'M' + ring.map((pt) => { const [x, y] = view.proj(pt[0], pt[1]); return `${x.toFixed(1)},${y.toFixed(1)}` }).join('L') + 'Z'
              )
              .join(' '),
          )
        }
      }
    }
    return paths
  }, [waterGeo, view])

  return (
    <div className="dc-overview-stage" aria-label="滇池全湖定位与北部研究格网概览">
      <div className="dc-overview-bug">滇池 · 研究范围</div>
      <svg
        viewBox={`0 0 ${view.W} ${view.H}`}
        className="dc-overview-svg"
        role="img"
        aria-label="滇池全湖水体轮廓与北部 281 个研究格网分布图"
      >
        <defs>
          <radialGradient id="dc-terrain-bg" cx="50%" cy="46%" r="65%">
            <stop offset="0%" stopColor="#dfebe7" />
            <stop offset="65%" stopColor="#c7dad6" />
            <stop offset="100%" stopColor="#b5cbc8" />
          </radialGradient>
        </defs>
        <rect width={view.W} height={view.H} fill="url(#dc-terrain-bg)" />

        {/* Subtle topographic contour hint rings around Xishan & Dianchi */}
        <g fill="none" stroke="rgba(21,58,64,0.12)" strokeWidth="1">
          <ellipse cx="150" cy="180" rx="88" ry="118" />
          <ellipse cx="150" cy="180" rx="54" ry="74" />
          <ellipse cx="445" cy="360" rx="95" ry="145" />
        </g>

        {/* Full Dianchi water reference (ESA WorldCover 2021) */}
        {waterPaths.length > 0 ? (
          waterPaths.map((d, idx) => (
            <path key={idx} d={d} fill="#186876" fillOpacity="0.92" stroke="#114b56" strokeWidth="1.4" />
          ))
        ) : (
          <path
            d="M175,68 L194,68 L196,122 L248,142 L292,188 L302,292 L352,368 L340,468 L280,552 L212,568 L164,515 L176,418 L158,310 L178,205 L168,125 Z"
            fill="#186876"
            fillOpacity="0.9"
            stroke="#114b56"
            strokeWidth="1.4"
          />
        )}

        {/* Northern 281 study grid cells highlighted in warm amber */}
        <g aria-label="北部 281 个研究格网">
          {cells.map((c) => {
            const pts = c.polygon
              .map((p) => {
                const [px, py] = view.proj(p[0], p[1])
                return `${px.toFixed(1)},${py.toFixed(1)}`
              })
              .join(' ')
            const isSel = focusCell?.id === c.id
            return (
              <polygon
                key={c.id}
                points={pts}
                fill={isSel ? '#b84c21' : '#e5a34d'}
                fillOpacity={isSel ? 0.95 : 0.84}
                stroke={isSel ? '#ffffff' : '#744012'}
                strokeWidth={isSel ? 1.6 : 0.55}
              />
            )
          })}
        </g>

        {/* North arrow */}
        <g transform={`translate(${view.W - 34}, 34)`} aria-hidden="true">
          <path d="M0,-14 L5,4 L0,0 L-5,4 Z" fill="#0f323a" />
          <text x="0" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f323a">N</text>
        </g>

        {/* Landmarks */}
        {LANDMARKS.map((lm) => {
          const [lx, ly] = view.proj(lm.lon, lm.lat)
          return (
            <text
              key={lm.name}
              x={lx}
              y={ly}
              textAnchor="middle"
              className={lm.kind === 'lake' ? 'dc-overview-lake-label' : 'dc-overview-place-label'}
            >
              {lm.name}
            </text>
          )
        })}

        {/* Caohai pin callout */}
        <g transform={`translate(${focusCenter[0]}, ${focusCenter[1]})`}>
          <line x1="0" y1="0" x2="18" y2="-28" stroke="#8b3414" strokeWidth="1.6" />
          <circle cx="0" cy="0" r="4.5" fill="#b84c21" stroke="#ffffff" strokeWidth="1.8" />
          <g transform="translate(14, -52)">
            <rect x="0" y="0" width="128" height="26" rx="3" fill="#ffffff" stroke="#d3ddda" />
            <rect x="0" y="24" width="128" height="3" fill="#c4501b" />
            <text x="10" y="17" fontSize="12.5" fontWeight="700" fill="#432514">
              {highlightedCellId ? `草海 · ${highlightedCellId}` : '草海 · 研究格网'}
            </text>
          </g>
        </g>
      </svg>

      <div className="dc-overview-foot">
        <span>北部 {cells.length || 281} 格 · 全湖轮廓仅供定位</span>
        <button type="button" onClick={onOpen3D}>查看三维地形</button>
      </div>
    </div>
  )
}
