import { useEffect, useMemo, useRef, useState } from 'react'
import './lake-terrain.css'
import {
  Camera, Check, Compass, Copy, Flame, Layers, LocateFixed,
  Maximize, Minus, Mountain, Pause, Play, Plus, Ruler, X
} from 'lucide-react'
import {
  Map as MapLibreMap, Marker, setWorkerUrl,
  type ExpressionSpecification, type GeoJSONSource, type StyleSpecification
} from 'maplibre-gl'
import type { FeatureCollection } from 'geojson'
import 'maplibre-gl/dist/maplibre-gl.css'
import terrainWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import {
  dianchiBasinScene, loadDetail, loadOverview, loadSite,
  loadWaterReference, nearbyAt, nearbyAsset, nearbyPackages, nearbyProtocol
} from './nearby'
import type { RemoteFocusTarget } from './MonitoringOverview.tsx'

setWorkerUrl(terrainWorker)

export type LakeCellInput = {
  id: string
  sector?: string
  status?: string
  high?: number | null
  level: (number | null)[]
  ndvi?: (number | null)[]
  coverage?: number[]
  polygon: [number, number][]
}

export type LakeReportInput = {
  month: string
  publishedAt: string
  sourceUrl: string
  conditions: Record<string, string>
  trophic: string
}

type ForecastHourLite = {
  time: string
  windSpeed?: number | null
  wind_speed_10m?: number | null
  windDirection?: number | null
  wind_direction_10m?: number | null
  temperature?: number | null
  temperature_2m?: number | null
}
type ForecastStationLite = { id: string; name: string; lon: number; lat: number; hours?: ForecastHourLite[] }
type FieldPointLite = {
  recordId: string
  name: string
  observedAt: string
  lon: number | null
  lat: number | null
  variable: string
  value: number | null
  unit: string
  source: string
}
type LakeDataMode = 'fai' | 'diff' | 'recurrent' | 'shore' | 'clean'
type AtmosphereMode = 'daylight' | 'dark'

const LAKE_VIEW_PRESETS = [
  { id: 'basin', name: '全湖', center: [102.668, 24.888] as [number, number], zoom: 10.9, pitch: 34, bearing: 0 },
  { id: 'north', name: '北岸格网', center: [102.688, 24.972] as [number, number], zoom: 12.6, pitch: 34, bearing: -8 },
] as const

const LAKE_LANDMARKS: { name: string; coords: [number, number]; minZoom: number }[] = [
  { name: '西山龙门', coords: [102.6345, 24.9565], minZoom: 11.8 },
  { name: '草海', coords: [102.6485, 24.9920], minZoom: 12.2 },
  { name: '海埂北岸', coords: [102.6660, 24.9625], minZoom: 12.2 },
  { name: '盘龙江口', coords: [102.6815, 24.9640], minZoom: 12.6 },
  { name: '斗南湿地', coords: [102.7685, 24.8920], minZoom: 12.4 },
  { name: '捞鱼河口', coords: [102.7661, 24.8117], minZoom: 11.4 },
]

const FIELD_VAR_LABELS: Record<string, string> = {
  tp: '总磷 TP',
  nh3_n: '氨氮 NH3-N',
  chl_a: '叶绿素 a',
  cod_mn: '高锰酸盐指数',
  secchi: '透明度 SD',
  do: '溶解氧 DO',
  temperature: '水温',
  water_level: '水位',
  ndvi: '岸带 NDVI',
}

function compass8(deg: number | null) {
  if (deg == null || !Number.isFinite(deg)) return { arrow: '•', label: '静风', hint: '' }
  const norm = ((deg % 360) + 360) % 360
  const idx = Math.round(norm / 45) % 8
  const labels = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风']
  const arrows = ['↓', '↙', '←', '↖', '↑', '↗', '→', '↘']
  const hint = idx >= 3 && idx <= 5 ? '向北岸/草海漂移' : idx >= 6 ? '向东岸漂移' : '常规沿岸'
  return { arrow: arrows[idx], label: labels[idx], hint }
}

function haversineMeters(a: [number, number], b: [number, number]) {
  const R = 6371000
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLon = ((b[0] - a[0]) * Math.PI) / 180
  const s1 = Math.sin(dLat / 2), s2 = Math.sin(dLon / 2)
  const q = s1 * s1 + Math.cos((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * s2 * s2
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, q)))
}

function polygonCenter(poly: [number, number][]): [number, number] {
  if (!poly.length) return [102.688, 24.972]
  let sx = 0, sy = 0
  for (const [x, y] of poly) { sx += x; sy += y }
  return [sx / poly.length, sy / poly.length]
}

function sectorLabel(s?: string) {
  if (s === 'caohai') return '草海'
  if (s === 'waihai') return '外海北岸'
  if (s === 'panlongjiang') return '盘龙江岸带'
  if (s === 'dounan') return '斗南湿地岸带'
  if (s === 'laoyuhe') return '捞鱼河岸带'
  return s || '滇池北岸'
}

function statusLabel(s?: string) {
  if (s === 'recurrent') return '首达后反弹'
  if (s === 'confirmed') return '首次消退达线'
  if (s === 'insufficient') return '有效月不足'
  if (s === 'unknown') return '缺测未定'
  return '一般观测'
}

function formatRawValue(v: number): string {
  const s = v.toFixed(7)
  const trimmed = s.replace(/(\.\d{5,}?)0+$/, '$1')
  return v < 0 ? '−' + trimmed.slice(1) : trimmed
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

function colorForFixedFai(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return 'url(#dc-svg-missing-hatch)'
  const stops: [number, number, number][] = [
    [22, 85, 116],
    [83, 157, 174],
    [236, 242, 223],
    [242, 172, 98],
    [179, 59, 32],
  ]
  const t = Math.max(0, Math.min(1, (v + 0.02) / 0.04)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(t))
  const f = t - i
  const r = Math.round(stops[i][0] + (stops[i + 1][0] - stops[i][0]) * f)
  const g = Math.round(stops[i][1] + (stops[i + 1][1] - stops[i][1]) * f)
  const b = Math.round(stops[i][2] + (stops[i + 1][2] - stops[i][2]) * f)
  return `rgb(${r}, ${g}, ${b})`
}

function createMissingHatchCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 12
  c.height = 12
  const ctx = c.getContext('2d')
  if (ctx) {
    ctx.fillStyle = 'rgba(80, 103, 105, 0.14)'
    ctx.fillRect(0, 0, 12, 12)
    ctx.strokeStyle = 'rgba(80, 103, 105, 0.62)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(-2, 10)
    ctx.lineTo(10, -2)
    ctx.moveTo(2, 14)
    ctx.lineTo(14, 2)
    ctx.stroke()
  }
  return c
}

function applyAtmosphere(m: MapLibreMap, mode: AtmosphereMode) {
  const isDay = mode === 'daylight'
  try {
    if (m.getLayer('land')) m.setPaintProperty('land', 'background-color', isDay ? '#eef2ec' : '#091319')
    if (m.getLayer('terrain-shade')) {
      m.setPaintProperty('terrain-shade', 'hillshade-exaggeration', isDay ? 0.34 : 0.44)
      m.setPaintProperty('terrain-shade', 'hillshade-shadow-color', isDay ? '#364d56' : '#0a1620')
      m.setPaintProperty('terrain-shade', 'hillshade-highlight-color', isDay ? '#ffffff' : '#f0e9dc')
      m.setPaintProperty('terrain-shade', 'hillshade-accent-color', isDay ? '#4c6b73' : '#19353f')
    }
    m.setLight(isDay
      ? { anchor: 'viewport', color: '#ffffff', intensity: 0.56, position: [1.3, 315, 54] }
      : { anchor: 'viewport', color: '#f4eee4', intensity: 0.42, position: [1.35, 295, 34] })
    m.setSky(isDay
      ? { 'sky-color': '#cfe0ec', 'horizon-color': '#eef2ec', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.08, 'fog-color': '#eef2ec', 'fog-ground-blend': 0.0 }
      : { 'sky-color': '#0b1922', 'horizon-color': '#1e3b47', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.78, 'fog-color': '#12232c', 'fog-ground-blend': 0.35 })
  } catch {}
}

export function LakeTerrain({
  cells = [],
  frames = [],
  frameIndex = 131,
  frameLabel = '2025-12',
  shoreCells = [],
  shoreFrames = [],
  lakeReports = [],
  compareYears = { base: 2024, target: 2025 },
  selectedCellId = null,
  focusTick = 0,
  onFrameChange,
  onBack,
  onInspectCell,
  onOpenFieldData,
  onOpenRemotePixel,
}: {
  cells?: LakeCellInput[]
  frames?: string[]
  frameIndex?: number
  frameLabel?: string
  shoreCells?: LakeCellInput[]
  shoreFrames?: string[]
  lakeReports?: LakeReportInput[]
  compareYears?: { base: number; target: number }
  selectedCellId?: string | null
  focusTick?: number
  onFrameChange?: (index: number) => void
  onBack?: () => void
  onInspectCell?: (cellId: string, frameIndex: number) => void
  onOpenFieldData?: () => void
  onOpenRemotePixel?: (target: Omit<RemoteFocusTarget, 'tick'>) => void
} = {}) {
  const sites = useMemo(
    () => nearbyPackages.filter((p) => p.center[0] > 102.4 && p.center[0] < 103.1 && p.center[1] > 24.4 && p.center[1] < 25.5),
    []
  )
  const webglSupported = useMemo(() => hasWebGL(), [])
  const [fallback, setFallback] = useState(() => !webglSupported)
  const [fallbackMsg, setFallbackMsg] = useState(() => (webglSupported ? '' : '底图失败：已切到可读数的二维图'))
  const [preset, setPreset] = useState<string>('north')
  const [pitch, setPitch] = useState(true)
  const [exaggeration, setExaggeration] = useState<1 | 1.6>(1)
  const [dataMode, setDataMode] = useState<LakeDataMode>('fai')
  const [extrude, setExtrude] = useState(false)
  const [atmosphere, setAtmosphere] = useState<AtmosphereMode>('daylight')
  const [showHydrology, setShowHydrology] = useState(true)
  const [showWind, setShowWind] = useState(false)
  const [showFieldPoints, setShowFieldPoints] = useState(true)
  const [showOnlineSat, setShowOnlineSat] = useState(() =>
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('online') === '1'
  )
  const [overviewRetryTick, setOverviewRetryTick] = useState(0)
  const [layerMenuOpen, setLayerMenuOpen] = useState(false)
  const [measureOn, setMeasureOn] = useState(false)
  const [measurePts, setMeasurePts] = useState<[number, number][]>([])
  const [playing, setPlaying] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [picked, setPicked] = useState<{ kind: 'cell' | 'field'; id: string; field?: FieldPointLite } | null>(() =>
    selectedCellId ? { kind: 'cell', id: selectedCellId } : cells[0] ? { kind: 'cell', id: cells[0].id } : null
  )
  const [copiedCite, setCopiedCite] = useState(false)
  const [shotNotice, setShotNotice] = useState('')
  const [forecastStations, setForecastStations] = useState<ForecastStationLite[]>([])
  const [fieldPoints, setFieldPoints] = useState<FieldPointLite[]>([])
  const [waterGeo, setWaterGeo] = useState<FeatureCollection | null>(null)
  const [overviewStatus, setOverviewStatus] = useState<{ loading: boolean; imageryOk: boolean; elevationOk: boolean; notes: string[] }>({
    loading: true, imageryOk: false, elevationOk: false, notes: ['正在加载全湖参考底图与高程…'],
  })
  const [siteDegraded, setSiteDegraded] = useState<Record<string, string>>({})
  const [activeSiteName, setActiveSiteName] = useState<string>('')
  const [hud, setHud] = useState({ lon: 102.688, lat: 24.972, zoom: 12.6, pitch: 34, bearing: -8 })
  const [mapReadyTick, setMapReadyTick] = useState(0)

  const stageRef = useRef<HTMLElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const layerTriggerRef = useRef<HTMLButtonElement>(null)
  const layerPopoverRef = useRef<HTMLDivElement>(null)
  const current = useRef<MapLibreMap | null>(null)
  const markersRef = useRef<{ mk: Marker; minZoom: number }[]>([])
  const windMarkersRef = useRef<Marker[]>([])
  const siteAbortRef = useRef<AbortController | null>(null)
  const mapAbortRef = useRef<AbortController | null>(null)
  const siteStatusRef = useRef<Map<string, 'idle' | 'loading' | 'ready' | 'failed'>>(new Map())
  const closeupStatusRef = useRef<Map<string, 'idle' | 'loading' | 'ready' | 'failed'>>(new Map())
  const programmaticMove = useRef(false)
  const measureOnRef = useRef(measureOn); measureOnRef.current = measureOn
  const pitchRef = useRef(pitch); pitchRef.current = pitch
  const exaggerationRef = useRef(exaggeration); exaggerationRef.current = exaggeration
  const playingWaitingRef = useRef(false)

  const recurrentCount = useMemo(() => cells.filter((c) => c.status === 'recurrent').length, [cells])
  const overNativeZoom = showOnlineSat ? hud.zoom > 16.0 : hud.zoom > 14.5

  const activeLayer = useMemo(() => {
    if (dataMode === 'shore') {
      const sIdx = Math.max(0, shoreFrames.indexOf(frameLabel) >= 0 ? shoreFrames.indexOf(frameLabel) : shoreFrames.length ? shoreFrames.length - 1 : 0)
      return {
        kind: 'shore' as const,
        prefix: '岸带格',
        metricName: 'NDVI',
        unit: '无量纲',
        cells: shoreCells,
        timeline: shoreFrames,
        activeIdx: sIdx,
        activeDateLabel: shoreFrames[sIdx] ?? frameLabel,
        domain: [-0.4, 0.8] as [number, number],
        domainLabels: ['−0.40', '+0.80'] as [string, string],
        legendTitle: '固定色标 · 岸带 NDVI 无量纲（200 m 河口岸带）',
        legendGradient: 'linear-gradient(90deg, #7a5438 0%, #d4b872 25%, #e6ecd2 50%, #5fa364 75%, #125c3a 100%)',
        swatchEmptyNote: '□ 岸带仅作植被对比，不替代水域 FAI 或断面水质',
      }
    }
    if (dataMode === 'diff') {
      return {
        kind: 'water' as const,
        prefix: '水域格',
        metricName: 'ΔFAI',
        unit: '无量纲',
        cells,
        timeline: frames,
        activeIdx: frameIndex,
        activeDateLabel: frameLabel,
        domain: [-0.006, 0.006] as [number, number],
        domainLabels: ['−0.006', '+0.006'] as [string, string],
        legendTitle: `固定色标 · ${compareYears.base}→${compareYears.target} 年均差值 ΔFAI（蓝降红升）`,
        legendGradient: 'linear-gradient(90deg, #2563eb 0%, #60a5fa 35%, #e2e8f0 50%, #f59e0b 65%, #ef4444 100%)',
        swatchEmptyNote: '□ 南部非研究区不铺格',
      }
    }
    return {
      kind: 'water' as const,
      prefix: '水域格',
      metricName: 'FAI',
      unit: '无量纲',
      cells,
      timeline: frames,
      activeIdx: frameIndex,
      activeDateLabel: frameLabel,
      domain: [-0.02, 0.02] as [number, number],
      domainLabels: ['−0.020', '+0.020'] as [string, string],
      legendTitle: '固定色标 · FAI 无量纲（两期同尺不重拉伸）',
      legendGradient: 'linear-gradient(90deg, #165574 0%, #539dae 25%, #ecf2df 50%, #f2ac62 75%, #b33b20 100%)',
      swatchEmptyNote: '□ 南部非研究区不铺格',
    }
  }, [dataMode, cells, frames, frameIndex, frameLabel, shoreCells, shoreFrames, compareYears.base, compareYears.target])

  const frameCounts = useMemo(() => {
    let valid = 0
    for (const c of activeLayer.cells) {
      const series = activeLayer.kind === 'shore' ? (c.ndvi ?? c.level) : c.level
      const v = series[activeLayer.activeIdx]
      if (v != null && Number.isFinite(v)) valid++
    }
    return { valid, missing: Math.max(0, activeLayer.cells.length - valid), total: activeLayer.cells.length }
  }, [activeLayer])

  useEffect(() => {
    if (picked?.kind !== 'cell') return
    if (activeLayer.cells.some((c) => c.id === picked.id)) return
    const firstValid = activeLayer.cells.find((c) => {
      const s = activeLayer.kind === 'shore' ? (c.ndvi ?? c.level) : c.level
      return s[activeLayer.activeIdx] != null
    }) ?? activeLayer.cells[0]
    if (firstValid) setPicked({ kind: 'cell', id: firstValid.id })
  }, [activeLayer, picked?.kind, picked?.id])

  useEffect(() => {
    if (!layerMenuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setLayerMenuOpen(false)
        layerTriggerRef.current?.focus()
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (layerPopoverRef.current?.contains(target) || layerTriggerRef.current?.contains(target)) return
      setLayerMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [layerMenuOpen])

  useEffect(() => {
    if (!focusTick || !selectedCellId) return
    setPicked({ kind: 'cell', id: selectedCellId })
    const cell = cells.find((c) => c.id === selectedCellId)
    if (cell && current.current) {
      const center = polygonCenter(cell.polygon)
      programmaticMove.current = true
      current.current.easeTo({ center, zoom: 13.8, pitch: pitchRef.current ? 34 : 0, bearing: -8, duration: prefersReducedMotion() ? 0 : 180 })
      setPreset('cell')
    }
  }, [focusTick, selectedCellId, cells])

  useEffect(() => {
    const onVis = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  useEffect(() => {
    const stop = new AbortController()
    fetch('/api/live/forecast', { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        const pts = (v?.snapshot?.stations ?? []) as ForecastStationLite[]
        setForecastStations(pts.filter((s) => s.lon >= 102.4 && s.lon <= 103.1 && s.lat >= 24.4 && s.lat <= 25.5))
      })
      .catch(() => {})
    return () => stop.abort()
  }, [])

  useEffect(() => {
    const stop = new AbortController()
    const reload = () => {
      fetch('/api/field-data', { signal: stop.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((v) => {
          const imports = (v?.imports ?? []) as { records: FieldPointLite[] }[]
          const pts = imports.flatMap((b) => b.records ?? []).filter((r) => r.lon != null && r.lat != null && Number.isFinite(r.lon) && Number.isFinite(r.lat))
          setFieldPoints(pts)
        })
        .catch(() => {})
    }
    reload()
    window.addEventListener('jinsha-workspace-change', reload)
    return () => { stop.abort(); window.removeEventListener('jinsha-workspace-change', reload) }
  }, [])

  const activeReport = useMemo(() => {
    if (!lakeReports.length) return null
    const exact = lakeReports.find((r) => r.month === frameLabel)
    if (exact) return { report: exact, exact: true }
    const prior = lakeReports.filter((r) => r.month <= frameLabel).sort((a, b) => a.month.localeCompare(b.month)).at(-1)
    if (prior) return { report: prior, exact: false }
    const oldest = [...lakeReports].sort((a, b) => a.month.localeCompare(b.month))[0]
    return oldest ? { report: oldest, exact: false } : null
  }, [lakeReports, frameLabel])

  const cellsGeo = useMemo<FeatureCollection>(() => {
    if (dataMode === 'clean') return { type: 'FeatureCollection', features: [] }
    if (dataMode === 'shore') {
      const sIdx = Math.max(0, shoreFrames.indexOf(frameLabel) >= 0 ? shoreFrames.indexOf(frameLabel) : shoreFrames.length ? shoreFrames.length - 1 : 0)
      return {
        type: 'FeatureCollection',
        features: shoreCells.map((c) => {
          const v = (c.ndvi ?? c.level)?.[sIdx] ?? null
          const hasV = v != null && Number.isFinite(v)
          const norm = hasV ? Math.max(0, Math.min(1, (v + 0.4) / 1.2)) : null
          return {
            type: 'Feature' as const,
            geometry: { type: 'Polygon' as const, coordinates: [[...c.polygon, c.polygon[0]]] },
            properties: {
              id: c.id, kind: 'shore', sector: c.sector ?? '盘龙江', status: c.status ?? 'observed',
              value: v ?? -999, hasValue: hasV ? 1 : 0, norm: norm ?? -1, delta: 0, recurrent: 0, mode: 'shore',
              height: norm != null ? Math.round(20 + norm * 240) : 0,
            },
          }
        }),
      }
    }

    const baseIdx = frames.flatMap((f, i) => (f.startsWith(String(compareYears.base)) ? [i] : []))
    const targetIdx = frames.flatMap((f, i) => (f.startsWith(String(compareYears.target)) ? [i] : []))

    return {
      type: 'FeatureCollection',
      features: cells.map((c) => {
        const ring = [...c.polygon, c.polygon[0]]
        if (dataMode === 'diff') {
          const bVals = baseIdx.map((i) => c.level[i]).filter((v): v is number => v != null && Number.isFinite(v))
          const tVals = targetIdx.map((i) => c.level[i]).filter((v): v is number => v != null && Number.isFinite(v))
          const hasV = bVals.length > 0 && tVals.length > 0
          const d = hasV ? tVals.reduce((a, b) => a + b, 0) / tVals.length - bVals.reduce((a, b) => a + b, 0) / bVals.length : 0
          const norm = hasV ? Math.max(0, Math.min(1, (d + 0.008) / 0.016)) : null
          return {
            type: 'Feature' as const,
            geometry: { type: 'Polygon' as const, coordinates: [ring] },
            properties: {
              id: c.id, kind: 'lake', sector: c.sector ?? '滇池北岸', status: c.status ?? 'observed',
              value: hasV ? d : -999, hasValue: hasV ? 1 : 0, norm: norm ?? -1, delta: d,
              recurrent: c.status === 'recurrent' ? 1 : 0, mode: 'diff',
              height: norm != null ? Math.round(25 + Math.abs(d) * 24000) : 0,
            },
          }
        }
        const v = c.level[frameIndex]
        const hasV = v != null && Number.isFinite(v)
        // Fixed FAI color domain: [-0.020, +0.020] across every month!
        const norm = hasV ? Math.max(0, Math.min(1, (v + 0.02) / 0.04)) : null
        const rec = c.status === 'recurrent' ? 1 : 0
        return {
          type: 'Feature' as const,
          geometry: { type: 'Polygon' as const, coordinates: [ring] },
          properties: {
            id: c.id, kind: 'lake', sector: c.sector ?? '滇池北岸', status: c.status ?? 'observed',
            value: v ?? -999, hasValue: hasV ? 1 : 0, norm: norm ?? -1, delta: 0,
            recurrent: rec, mode: dataMode,
            height: norm != null ? Math.round(24 + Math.pow(norm, 1.3) * 320) : 0,
          },
        }
      }),
    }
  }, [cells, frames, frameIndex, frameLabel, shoreCells, shoreFrames, dataMode, compareYears.base, compareYears.target])

  const fieldGeo = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: fieldPoints.map((pt) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [pt.lon!, pt.lat!] },
      properties: {
        id: pt.recordId, name: pt.name, variable: pt.variable, value: pt.value ?? -999, unit: pt.unit,
        observedAt: pt.observedAt, source: pt.source,
        label: `${pt.recordId} ${FIELD_VAR_LABELS[pt.variable]?.split(' ')[0] ?? pt.variable} ${pt.value != null ? pt.value : '缺测'}${pt.unit}`,
      },
    })),
  }), [fieldPoints])

  const measureGeo = useMemo<FeatureCollection>(() => {
    const feats: FeatureCollection['features'] = measurePts.map((pt, idx) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: pt },
      properties: { label: idx === 0 ? '起点' : '终点' },
    }))
    if (measurePts.length === 2) {
      feats.push({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: measurePts }, properties: {} })
    }
    return { type: 'FeatureCollection', features: feats }
  }, [measurePts])

  const pickedDetails = useMemo(() => {
    if (!picked) return null
    if (picked.kind === 'field' && picked.field) {
      const f = picked.field
      return {
        kind: 'field' as const,
        id: f.recordId,
        sector: f.name,
        subtitle: `${FIELD_VAR_LABELS[f.variable] ?? f.variable}：${f.value != null ? `${f.value} ${f.unit}` : '缺测'} · ${f.observedAt.slice(0, 16).replace('T', ' ')}`,
        status: f.source || '本单位实测录入',
        citation: `[实测点位 ${f.recordId}（${f.name}）] ${f.observedAt} ${FIELD_VAR_LABELS[f.variable] ?? f.variable} = ${f.value != null ? `${f.value} ${f.unit}` : '缺测'}，来源：${f.source || '人工导入'}。`,
      }
    }
    const list = activeLayer.cells
    const c = list.find((r) => r.id === picked.id) ?? list[0]
    if (!c) return null
    const isShore = activeLayer.kind === 'shore'
    const series = isShore ? (c.ndvi ?? c.level) : c.level
    const timeline = activeLayer.timeline
    const idx = activeLayer.activeIdx
    const val = series[idx]
    const cov = c.coverage?.[idx]
    const validPairs = series.flatMap((v, i) => (v != null && Number.isFinite(v) ? [{ i, v, m: timeline[i] ?? '' }] : []))
    const peak = validPairs.reduce<{ i: number; v: number; m: string } | null>((best, cur) => (!best || cur.v > best.v ? cur : best), null)
    const lo = validPairs.length ? Math.min(...validPairs.map((p) => p.v)) : 0
    const hi = validPairs.length ? Math.max(...validPairs.map((p) => p.v)) : 1
    const span = hi - lo || 1
    const sparkSegments: string[] = []
    let curSeg: string[] = []
    for (let i = 0; i < series.length; i++) {
      const sv = series[i]
      if (sv != null && Number.isFinite(sv)) {
        const x = series.length > 1 ? (i / (series.length - 1)) * 228 + 6 : 120
        const y = 40 - ((sv - lo) / span) * 32
        curSeg.push(`${x.toFixed(1)},${y.toFixed(1)}`)
      } else if (curSeg.length) {
        sparkSegments.push(curSeg.join(' '))
        curSeg = []
      }
    }
    if (curSeg.length) sparkSegments.push(curSeg.join(' '))
    const curX = series.length > 1 ? (idx / (series.length - 1)) * 228 + 6 : 120
    const curY = val != null && Number.isFinite(val) ? 40 - ((val - lo) / span) * 32 : null
    const metricName = isShore ? 'NDVI' : 'FAI'
    const numStr = val != null && Number.isFinite(val) ? formatRawValue(val) : '缺测（斜纹）'
    const saturated = val != null && Number.isFinite(val) && (val > 0.02 || val < -0.02) && metricName === 'FAI'
    const citation = isShore
      ? `[岸带格网 ${c.id} · ${sectorLabel(c.sector)}] ${timeline[idx] ?? frameLabel} NDVI = ${numStr}（共 ${validPairs.length}/${series.length} 期有效${peak ? `，峰值 ${formatRawValue(peak.v)} @ ${peak.m}` : ''}）。`
      : `[水域格网 ${c.id} · ${sectorLabel(c.sector)}] ${frameLabel} ${metricName} = ${numStr}${cov != null ? `，有效覆盖 ${(cov * 100).toFixed(1)}%` : ''}；${series.length} 期有效 ${validPairs.length} / 缺测 ${series.length - validPairs.length} 期${peak ? `，历史峰值 ${formatRawValue(peak.v)} (${peak.m})` : ''}；状态：${statusLabel(c.status)}。`
    return {
      kind: 'cell' as const,
      id: c.id,
      prefix: activeLayer.prefix,
      isShore,
      sector: sectorLabel(c.sector),
      value: val != null && Number.isFinite(val) ? val : null,
      formattedValue: numStr,
      saturated,
      coverage: cov != null ? Math.round(cov * 1000) / 10 : null,
      statusText: statusLabel(c.status),
      metricName,
      totalCount: series.length,
      validCount: validPairs.length,
      missingCount: series.length - validPairs.length,
      peak,
      sparkSegments,
      curX,
      curY,
      citation,
    }
  }, [picked, activeLayer, frameLabel])

  const cellsGeoRef = useRef(cellsGeo); cellsGeoRef.current = cellsGeo
  const fieldGeoRef = useRef(fieldGeo); fieldGeoRef.current = fieldGeo
  const atmosphereRef = useRef(atmosphere); atmosphereRef.current = atmosphere
  const showHydrologyRef = useRef(showHydrology); showHydrologyRef.current = showHydrology

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  function ensureHdCloseups(map: MapLibreMap | null) {
    if (!map || map.getZoom() < 13.5) return
    const closeups = (dianchiBasinScene as { closeups?: { id: string; file: string; bounds: number[] }[] }).closeups ?? []
    const vb = map.getBounds()
    const [vw, vs, ve, vn] = [vb.getWest(), vb.getSouth(), vb.getEast(), vb.getNorth()]
    const signal = mapAbortRef.current?.signal ?? new AbortController().signal
    for (const hd of closeups) {
      const [hw, hs, he, hn] = hd.bounds
      const intersects = !(he < vw || hw > ve || hn < vs || hs > vn)
      if (!intersects) continue
      const st = closeupStatusRef.current.get(hd.id)
      if (st === 'loading' || st === 'ready' || map.getSource('hd-offline-' + hd.id)) continue
      closeupStatusRef.current.set(hd.id, 'loading')
      void loadDetail(hd.id, signal).then((ok) => {
        if (!ok || signal.aborted) {
          if (!signal.aborted) closeupStatusRef.current.set(hd.id, 'failed')
          return
        }
        closeupStatusRef.current.set(hd.id, 'ready')
        if (map.getSource('hd-offline-' + hd.id)) return
        try {
          map.addSource('hd-offline-' + hd.id, {
            type: 'image',
            url: nearbyAsset(hd.file),
            coordinates: [[hw, hn], [he, hn], [he, hs], [hw, hs]],
          })
          const beforeId = map.getLayer('water-ref-fill') ? 'water-ref-fill' : undefined
          map.addLayer({ id: 'hd-offline-' + hd.id, type: 'raster', source: 'hd-offline-' + hd.id, paint: { 'raster-fade-duration': 120 } }, beforeId)
        } catch {
          closeupStatusRef.current.set(hd.id, 'failed')
        }
      }).catch(() => {
        if (!signal.aborted) closeupStatusRef.current.set(hd.id, 'failed')
      })
    }
  }

  function triggerSiteLoad(siteId: string, map: MapLibreMap | null) {
    const site = sites.find((s) => s.id === siteId)
    if (!site) return
    setActiveSiteName(site.name)
    ensureHdCloseups(map)
    const curStatus = siteStatusRef.current.get(site.id)
    if (curStatus === 'ready' || curStatus === 'loading') return
    siteStatusRef.current.set(site.id, 'loading')
    siteAbortRef.current?.abort()
    const ctrl = new AbortController()
    siteAbortRef.current = ctrl
    void loadSite(site.id, ctrl.signal).then((res) => {
      if (ctrl.signal.aborted) {
        if (siteStatusRef.current.get(site.id) === 'loading') siteStatusRef.current.set(site.id, 'idle')
        return
      }
      siteStatusRef.current.set(site.id, res.imageryOk && !res.degradedReason ? 'ready' : res.imageryOk ? 'ready' : 'failed')
      if (res.degradedReason) {
        setSiteDegraded((prev) => ({ ...prev, [site.id]: res.degradedReason! }))
      } else {
        setSiteDegraded((prev) => {
          if (!prev[site.id]) return prev
          const copy = { ...prev }
          delete copy[site.id]
          return copy
        })
      }
      if (map && res.imageryOk && !map.getSource('closeup-' + site.id)) {
        const [w, s, e, n] = site.imagery.bounds
        try {
          map.addSource('closeup-' + site.id, {
            type: 'image',
            url: nearbyAsset(site.imagery.file),
            coordinates: [[w, n], [e, n], [e, s], [w, s]],
          })
          const beforeId = map.getStyle()?.layers?.find((l) => l.id.startsWith('hd-offline-') || l.id === 'water-ref-fill')?.id
          map.addLayer(
            {
              id: 'closeup-' + site.id,
              type: 'raster',
              source: 'closeup-' + site.id,
              paint: {
                'raster-fade-duration': 120,
                'raster-opacity': ['interpolate', ['linear'], ['zoom'], 12.2, 0, 13.2, 1] as ExpressionSpecification,
              },
            },
            beforeId
          )
        } catch {}
      }
      if (map && res.imageryOk) ensureHdCloseups(map)
    }).catch(() => {
      if (!ctrl.signal.aborted) siteStatusRef.current.set(site.id, 'failed')
    })
  }

  useEffect(() => {
    if (fallback || !surface.current || !sites.length) return
    let alive = true
    const mountStart = performance.now()
    const markStage = (key: string) => {
      const val = String(Math.round(performance.now() - mountStart))
      if (stageRef.current) stageRef.current.setAttribute(key, val)
      if (surface.current) surface.current.setAttribute(key, val)
    }

    const stop = new AbortController()
    mapAbortRef.current = stop
    nearbyProtocol()
    const basinDem = dianchiBasinScene.elevation
    const [bw, bs, be, bn] = dianchiBasinScene.imagery.bounds
    const initialCell = selectedCellId ? cells.find((c) => c.id === selectedCellId) : null
    const openCenter: [number, number] = initialCell ? polygonCenter(initialCell.polygon) : LAKE_VIEW_PRESETS[1].center
    const openZoom = initialCell ? 13.8 : LAKE_VIEW_PRESETS[1].zoom
    const empty: FeatureCollection = { type: 'FeatureCollection', features: [] }

    // Stage 1: Construct MapLibre immediately with neutral land + water outline source + 281-cell grid
    let map: MapLibreMap
    try {
      const sources: StyleSpecification['sources'] = {
        'water-ref': { type: 'geojson', data: empty },
        basin: { type: 'geojson', data: empty },
        rivers: { type: 'geojson', data: empty },
        ...(showOnlineSat
          ? {
              'hd-sat': {
                type: 'raster' as const,
                tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
                tileSize: 256, minzoom: 8, maxzoom: 19,
              },
            }
          : {}),
        'fai-cells': { type: 'geojson', data: cellsGeoRef.current },
        'field-pts': { type: 'geojson', data: fieldGeoRef.current },
        measure: { type: 'geojson', data: empty },
      }
      const isDay = atmosphereRef.current === 'daylight'
      const hydroVis: 'visible' | 'none' = showHydrologyRef.current ? 'visible' : 'none'
      const layers: StyleSpecification['layers'] = [
        { id: 'land', type: 'background', paint: { 'background-color': isDay ? '#eef2ec' : '#091319' } },
        ...(showOnlineSat
          ? [{ id: 'hd-sat-layer', type: 'raster' as const, source: 'hd-sat', minzoom: 8, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 140 } }]
          : []),
        { id: 'water-ref-fill', type: 'fill', source: 'water-ref', paint: { 'fill-color': isDay ? '#cfe4ea' : '#0f2c38', 'fill-opacity': 0.72 } },
        { id: 'water-ref-line', type: 'line', source: 'water-ref', paint: { 'line-color': isDay ? '#6d99a6' : '#2a5f6f', 'line-width': 1.2 } },
        { id: 'basin-outline', type: 'line', source: 'basin', layout: { visibility: hydroVis, 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#006c5b', 'line-width': 1.4, 'line-opacity': 0.65, 'line-dasharray': [4, 2] } },
        { id: 'basin-rivers', type: 'line', source: 'rivers', layout: { visibility: hydroVis, 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': ['case', ['==', ['get', 'role'], 'main'], 2.0, 1.0], 'line-opacity': 0.72 } },
        { id: 'fai-hit', type: 'fill', source: 'fai-cells', paint: { 'fill-color': '#000000', 'fill-opacity': 0.001 } },
        { id: 'fai-missing', type: 'fill', source: 'fai-cells', filter: ['==', ['get', 'hasValue'], 0], paint: { 'fill-color': 'rgba(80,103,105,0.12)', 'fill-opacity': 0.85 } },
        {
          id: 'fai-flat',
          type: 'fill',
          source: 'fai-cells',
          filter: ['>', ['get', 'hasValue'], 0],
          paint: {
            'fill-color': [
              'case',
              ['==', ['get', 'mode'], 'diff'],
              ['interpolate', ['linear'], ['get', 'delta'], -0.006, '#2563eb', -0.001, '#60a5fa', 0, '#e2e8f0', 0.001, '#f59e0b', 0.006, '#ef4444'],
              ['==', ['get', 'mode'], 'shore'],
              ['interpolate', ['linear'], ['get', 'norm'], 0, '#7a5438', 0.25, '#d4b872', 0.5, '#e6ecd2', 0.75, '#5fa364', 1, '#125c3a'],
              ['interpolate', ['linear'], ['get', 'norm'], 0, '#165574', 0.25, '#539dae', 0.5, '#ecf2df', 0.75, '#f2ac62', 1, '#b33b20'],
            ],
            'fill-opacity': 0.78,
          },
        },
        {
          id: 'fai-extrude',
          type: 'fill-extrusion',
          source: 'fai-cells',
          filter: ['>', ['get', 'hasValue'], 0],
          layout: { visibility: 'none' },
          paint: {
            'fill-extrusion-color': [
              'case',
              ['==', ['get', 'mode'], 'diff'],
              ['interpolate', ['linear'], ['get', 'delta'], -0.006, '#2563eb', 0, '#e2e8f0', 0.006, '#ef4444'],
              ['==', ['get', 'mode'], 'shore'],
              ['interpolate', ['linear'], ['get', 'norm'], 0, '#7a5438', 0.25, '#d4b872', 0.5, '#e6ecd2', 0.75, '#5fa364', 1, '#125c3a'],
              ['interpolate', ['linear'], ['get', 'norm'], 0, '#165574', 0.25, '#539dae', 0.5, '#ecf2df', 0.75, '#f2ac62', 1, '#b33b20'],
            ],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.85,
          },
        },
        { id: 'fai-border', type: 'line', source: 'fai-cells', paint: { 'line-color': ['case', ['==', ['get', 'hasValue'], 1], 'rgba(21,46,49,0.42)', 'rgba(80,103,105,0.28)'], 'line-width': 0.8 } },
        { id: 'fai-selected', type: 'line', source: 'fai-cells', filter: ['==', ['get', 'id'], picked?.kind === 'cell' ? picked.id : ''], paint: { 'line-color': '#ac401c', 'line-width': 3.2 } },
        { id: 'field-pts-circle', type: 'circle', source: 'field-pts', paint: { 'circle-radius': 6.5, 'circle-color': '#0284c7', 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' } },
        { id: 'measure-line', type: 'line', source: 'measure', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ac401c', 'line-width': 3, 'line-dasharray': [2, 1.5] } },
        { id: 'measure-pts', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5.5, 'circle-color': '#ac401c', 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' } },
      ]

      map = current.current = new MapLibreMap({
        container: surface.current,
        center: openCenter,
        zoom: openZoom,
        minZoom: showOnlineSat ? 10.0 : 10.6,
        maxZoom: 18.0,
        maxBounds: showOnlineSat ? [[102.30, 24.42], [103.12, 25.42]] : [[bw - 0.04, bs - 0.04], [be + 0.04, bn + 0.04]],
        pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        pitch: pitchRef.current ? 34 : 0,
        bearing: -8,
        maxPitch: 60,
        canvasContextAttributes: { preserveDrawingBuffer: true },
        attributionControl: false,
        style: { version: 8, sources, layers },
      })
      map.getCanvas().addEventListener('webglcontextlost', (e) => {
        e.preventDefault()
        if (!alive) return
        setFallbackMsg('三维画布上下文丢失：已切到可读数的二维图')
        setFallback(true)
      })
    } catch {
      if (alive) {
        setFallbackMsg('底图失败：已切到可读数的二维图')
        setFallback(true)
      }
      return
    }

    let hudRaf = 0
    const flushHud = () => {
      hudRaf = 0
      if (!alive) return
      const c = map.getCenter(), z = Number(map.getZoom().toFixed(2))
      setHud({ lon: Number(c.lng.toFixed(4)), lat: Number(c.lat.toFixed(4)), zoom: z, pitch: Math.round(map.getPitch()), bearing: Math.round(map.getBearing()) })
      for (const row of markersRef.current) row.mk.getElement().style.display = z >= row.minZoom ? 'inline-flex' : 'none'
    }
    const scheduleHud = () => { if (!hudRaf) hudRaf = requestAnimationFrame(flushHud) }
    map.on('move', scheduleHud)

    const syncViewportSites = () => {
      if (!alive) return
      const c = map.getCenter(), z = map.getZoom()
      if (z >= 12.2) {
        const hitSite = nearbyAt(c.lng, c.lat)
        if (hitSite) triggerSiteLoad(hitSite.id, map)
        else setActiveSiteName('')
      } else {
        setActiveSiteName('')
      }
      ensureHdCloseups(map)
    }
    map.on('moveend', syncViewportSites)
    map.on('zoomend', syncViewportSites)

    map.on('click', (ev) => {
      if (measureOnRef.current) {
        const pt: [number, number] = [Number(ev.lngLat.lng.toFixed(5)), Number(ev.lngLat.lat.toFixed(5))]
        setMeasurePts((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]))
        return
      }
      const fHits = map.queryRenderedFeatures(ev.point, { layers: ['field-pts-circle'].filter((id) => map.getLayer(id)) })
      const fid = fHits[0]?.properties?.id
      if (fid) {
        const match = fieldGeoRef.current.features.find((f) => f.properties?.id === fid)?.properties
        if (match) {
          setPicked({
            kind: 'field', id: String(fid),
            field: { recordId: String(match.id), name: String(match.name), observedAt: String(match.observedAt), lon: ev.lngLat.lng, lat: ev.lngLat.lat, variable: String(match.variable), value: match.value === -999 ? null : Number(match.value), unit: String(match.unit), source: String(match.source) },
          })
          return
        }
      }
      const hits = map.queryRenderedFeatures(ev.point, { layers: ['fai-extrude', 'fai-flat', 'fai-missing', 'fai-hit'].filter((id) => map.getLayer(id)) })
      const id = hits[0]?.properties?.id
      if (id) setPicked({ kind: 'cell', id: String(id) })
    })

    for (const lyr of ['fai-hit', 'fai-flat', 'fai-missing', 'fai-extrude', 'field-pts-circle']) {
      map.on('mouseenter', lyr, () => { map.getCanvas().style.cursor = measureOnRef.current ? 'crosshair' : 'pointer' })
      map.on('mouseleave', lyr, () => { map.getCanvas().style.cursor = measureOnRef.current ? 'crosshair' : '' })
    }

    // Never collapse the whole map on partial tile/layer failure!
    map.on('error', () => {})

    markStage('data-stage-selection-ready')

    map.once('load', () => {
      if (!alive) return
      markStage('data-stage-base-visible')
      try {
        const hatchCanvas = createMissingHatchCanvas()
        const ctx = hatchCanvas.getContext('2d')!
        const imgData = ctx.getImageData(0, 0, hatchCanvas.width, hatchCanvas.height)
        if (!map.hasImage('fai-missing-hatch')) {
          map.addImage('fai-missing-hatch', { width: hatchCanvas.width, height: hatchCanvas.height, data: new Uint8Array(imgData.data.buffer) })
        }
        if (map.getLayer('fai-missing')) map.setPaintProperty('fai-missing', 'fill-pattern', 'fai-missing-hatch')
      } catch {}

      applyAtmosphere(map, atmosphereRef.current)
      markersRef.current = LAKE_LANDMARKS.map((lm) => {
        const el = document.createElement('div')
        el.className = 'dc-obs-marker'
        el.textContent = lm.name
        const mk = new Marker({ element: el, anchor: 'bottom' }).setLngLat(lm.coords).addTo(map)
        return { mk, minZoom: lm.minZoom }
      })
      flushHud()

      // Immediately hydrate simplified 2021 water + optional river vectors
      void loadWaterReference(stop.signal).then((refGeo) => {
        if (!alive || !refGeo) return
        setWaterGeo(refGeo)
        const src = map.getSource('water-ref') as GeoJSONSource | undefined
        if (src) src.setData(refGeo)
      }).catch(() => {})

      void Promise.all([
        fetch('/api/layers/basin', { signal: stop.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/layers/river-network', { signal: stop.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]).then(([basinData, riverData]) => {
        if (!alive) return
        if (basinData) (map.getSource('basin') as GeoJSONSource | undefined)?.setData(basinData as FeatureCollection)
        if (riverData) (map.getSource('rivers') as GeoJSONSource | undefined)?.setData(riverData as FeatureCollection)
      })

      // Stage 2 & 3: Overview imagery & DEM asynchronously without blocking 2D grid interaction
      void loadOverview(stop.signal).then((ov) => {
        if (!alive) return
        setOverviewStatus({ loading: false, imageryOk: ov.imageryOk, elevationOk: ov.elevationOk, notes: ov.degraded })
        if (ov.imageryOk && !map.getSource('basin-img')) {
          try {
            map.addSource('basin-img', {
              type: 'image',
              url: nearbyAsset(dianchiBasinScene.imagery.file),
              coordinates: [[bw, bn], [be, bn], [be, bs], [bw, bs]],
            })
            const beforeId = map.getStyle()?.layers?.find((l) => l.id.startsWith('closeup-') || l.id.startsWith('hd-offline-') || l.id === 'water-ref-fill')?.id
            map.addLayer({ id: 'basin-base', type: 'raster', source: 'basin-img', layout: { visibility: showOnlineSat ? 'none' : 'visible' }, paint: { 'raster-fade-duration': 140 } }, beforeId)
          } catch {}
        }
        if (ov.elevationOk && !map.getSource('basin-dem')) {
          try {
            map.addSource('basin-dem', {
              type: 'raster-dem',
              tiles: ['jinsha-nearby://basin/{z}/{x}/{y}'],
              encoding: 'terrarium',
              tileSize: 256,
              minzoom: basinDem.zoom,
              maxzoom: basinDem.zoom,
            })
            const beforeId = map.getLayer('water-ref-fill') ? 'water-ref-fill' : undefined
            map.addLayer({
              id: 'terrain-shade',
              type: 'hillshade',
              source: 'basin-dem',
              paint: { 'hillshade-illumination-direction': 315, 'hillshade-exaggeration': atmosphereRef.current === 'daylight' ? 0.34 : 0.44 },
            }, beforeId)
            map.setTerrain({ source: 'basin-dem', exaggeration: exaggerationRef.current })
          } catch {}
        }
        if (ov.imageryOk || ov.elevationOk) {
          markStage('data-stage-terrain-ready')
          if (surface.current) surface.current.dataset.mapReady = 'true'
          if (stageRef.current) stageRef.current.dataset.mapReady = 'true'
        } else {
          if (surface.current) surface.current.dataset.mapReady = 'degraded'
          if (stageRef.current) {
            stageRef.current.dataset.mapReady = 'degraded'
            stageRef.current.dataset.overviewFailed = 'true'
          }
        }
        setMapReadyTick((n) => n + 1)

        // Stage 4: Viewport site closeup on demand
        const c = map.getCenter()
        const initSite = nearbyAt(c.lng, c.lat)
        if (initSite) triggerSiteLoad(initSite.id, map)
        map.once('idle', () => { if (alive) markStage('data-stage-imagery-settled') })
      }).catch(() => {
        if (!alive) return
        setOverviewStatus({ loading: false, imageryOk: false, elevationOk: false, notes: ['全湖地形与底图加载失败，已保留可读数格网'] })
        if (surface.current) surface.current.dataset.mapReady = 'degraded'
        if (stageRef.current) {
          stageRef.current.dataset.mapReady = 'degraded'
          stageRef.current.dataset.overviewFailed = 'true'
        }
        setMapReadyTick((n) => n + 1)
      })
    })

    return () => {
      alive = false
      stop.abort()
      siteAbortRef.current?.abort()
      if (hudRaf) cancelAnimationFrame(hudRaf)
      for (const row of markersRef.current) row.mk.remove()
      markersRef.current = []
      for (const mk of windMarkersRef.current) mk.remove()
      windMarkersRef.current = []
      siteStatusRef.current.clear()
      closeupStatusRef.current.clear()
      current.current?.remove()
      current.current = null
    }
  }, [fallback])

  useEffect(() => {
    const m = current.current
    if (!m) return
    ;(m.getSource('fai-cells') as GeoJSONSource | undefined)?.setData(cellsGeo)
  }, [cellsGeo])

  useEffect(() => {
    const m = current.current
    if (!m) return
    ;(m.getSource('field-pts') as GeoJSONSource | undefined)?.setData(fieldGeo)
  }, [fieldGeo])

  useEffect(() => {
    const m = current.current
    if (!m) return
    ;(m.getSource('measure') as GeoJSONSource | undefined)?.setData(measureGeo)
  }, [measureGeo])

  useEffect(() => {
    const m = current.current
    if (!m) return
    m.getCanvas().style.cursor = measureOn ? 'crosshair' : ''
  }, [measureOn])

  useEffect(() => {
    const m = current.current
    if (!m || !m.isStyleLoaded()) return
    applyAtmosphere(m, atmosphere)
  }, [atmosphere])

  useEffect(() => {
    const m = current.current
    if (!m) return
    const vis = showHydrology ? 'visible' : 'none'
    for (const lid of ['basin-rivers', 'basin-outline']) if (m.getLayer(lid)) m.setLayoutProperty(lid, 'visibility', vis)
  }, [showHydrology])

  useEffect(() => {
    const m = current.current
    if (!m || !m.getLayer('field-pts-circle')) return
    m.setLayoutProperty('field-pts-circle', 'visibility', showFieldPoints ? 'visible' : 'none')
  }, [showFieldPoints])

  useEffect(() => {
    if (!overviewRetryTick) return
    const m = current.current
    if (!m) return
    const [bw, bs, be, bn] = dianchiBasinScene.imagery.bounds
    const basinDem = dianchiBasinScene.elevation
    const ctrl = new AbortController()
    setOverviewStatus({ loading: true, imageryOk: false, elevationOk: false, notes: ['正在重新加载全湖地形与底图…'] })
    void loadOverview(ctrl.signal).then((ov) => {
      if (ctrl.signal.aborted) return
      setOverviewStatus({ loading: false, imageryOk: ov.imageryOk, elevationOk: ov.elevationOk, notes: ov.degraded })
      if (ov.imageryOk && !m.getSource('basin-img')) {
        try {
          m.addSource('basin-img', { type: 'image', url: nearbyAsset(dianchiBasinScene.imagery.file), coordinates: [[bw, bn], [be, bn], [be, bs], [bw, bs]] })
          const beforeId = m.getStyle()?.layers?.find((l) => l.id.startsWith('closeup-') || l.id.startsWith('hd-offline-') || l.id === 'water-ref-fill')?.id
          m.addLayer({ id: 'basin-base', type: 'raster', source: 'basin-img', layout: { visibility: showOnlineSat ? 'none' : 'visible' }, paint: { 'raster-fade-duration': 140 } }, beforeId)
        } catch {}
      }
      if (ov.elevationOk && !m.getSource('basin-dem')) {
        try {
          m.addSource('basin-dem', { type: 'raster-dem', tiles: ['jinsha-nearby://basin/{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 256, minzoom: basinDem.zoom, maxzoom: basinDem.zoom })
          const beforeId = m.getLayer('water-ref-fill') ? 'water-ref-fill' : undefined
          m.addLayer({ id: 'terrain-shade', type: 'hillshade', source: 'basin-dem', paint: { 'hillshade-illumination-direction': 315, 'hillshade-exaggeration': atmosphereRef.current === 'daylight' ? 0.34 : 0.44 } }, beforeId)
          m.setTerrain({ source: 'basin-dem', exaggeration: exaggerationRef.current })
        } catch {}
      }
      if (ov.imageryOk || ov.elevationOk) {
        if (surface.current) surface.current.dataset.mapReady = 'true'
        if (stageRef.current) { stageRef.current.dataset.mapReady = 'true'; delete stageRef.current.dataset.overviewFailed }
      }
    }).catch(() => {
      if (!ctrl.signal.aborted) setOverviewStatus({ loading: false, imageryOk: false, elevationOk: false, notes: ['全湖地形与底图重试失败，已保留可读数格网'] })
    })
    return () => ctrl.abort()
  }, [overviewRetryTick])

  useEffect(() => {
    const m = current.current
    if (!m || !m.isStyleLoaded()) return
    const [bw, bs, be, bn] = dianchiBasinScene.imagery.bounds
    if (showOnlineSat) {
      if (!m.getSource('hd-sat')) {
        try {
          m.addSource('hd-sat', {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256, minzoom: 8, maxzoom: 19,
          })
          const beforeId = m.getStyle()?.layers?.find((l) => l.id === 'basin-base' || l.id === 'water-ref-fill')?.id
          m.addLayer({ id: 'hd-sat-layer', type: 'raster', source: 'hd-sat', minzoom: 8, paint: { 'raster-opacity': 0.88, 'raster-fade-duration': 140 } }, beforeId)
        } catch {}
      }
      if (m.getLayer('basin-base')) m.setLayoutProperty('basin-base', 'visibility', 'none')
      m.setMinZoom(10.0)
      m.setMaxBounds([[102.30, 24.42], [103.12, 25.42]])
    } else {
      try { if (m.getLayer('hd-sat-layer')) m.removeLayer('hd-sat-layer') } catch {}
      try { if (m.getSource('hd-sat')) m.removeSource('hd-sat') } catch {}
      if (m.getLayer('basin-base')) m.setLayoutProperty('basin-base', 'visibility', 'visible')
      m.setMinZoom(10.6)
      m.setMaxBounds([[bw - 0.04, bs - 0.04], [be + 0.04, bn + 0.04]])
    }
  }, [showOnlineSat, mapReadyTick])

  useEffect(() => {
    const m = current.current
    if (!m) return
    try { if (m.getSource('basin-dem')) m.setTerrain({ source: 'basin-dem', exaggeration }) } catch {}
  }, [exaggeration])

  useEffect(() => {
    const m = current.current
    if (!m || !m.getLayer('fai-selected')) return
    m.setFilter('fai-selected', ['==', ['get', 'id'], picked?.kind === 'cell' ? picked.id : ''])
  }, [picked])

  useEffect(() => {
    for (const mk of windMarkersRef.current) mk.remove()
    windMarkersRef.current = []
    const m = current.current
    if (!m || !showWind || !forecastStations.length) return
    windMarkersRef.current = forecastStations.map((st) => {
      const h = st.hours?.[0]
      const spd = h?.windSpeed ?? h?.wind_speed_10m ?? null
      const dir = h?.windDirection ?? h?.wind_direction_10m ?? null
      const tmp = h?.temperature ?? h?.temperature_2m ?? null
      const c = compass8(dir)
      const el = document.createElement('div')
      el.className = 'dc-obs-wind-marker'
      el.textContent = `${c.arrow} ${st.name} ${c.label}${spd != null ? ` ${spd.toFixed(1)}m/s` : ''}${tmp != null ? ` · ${Math.round(tmp)}°C` : ''}`
      el.title = c.hint ? `${c.label}：${c.hint}` : c.label
      return new Marker({ element: el, anchor: 'center' }).setLngLat([st.lon, st.lat]).addTo(m)
    })
  }, [showWind, forecastStations, mapReadyTick])

  useEffect(() => {
    if (!playing || !frames.length || !onFrameChange) return
    let cancelled = false
    const scheduleNext = () => {
      if (cancelled || document.hidden) return
      const m = current.current
      if (m && !playingWaitingRef.current) {
        playingWaitingRef.current = true
        const timer = window.setTimeout(() => {
          playingWaitingRef.current = false
          if (!cancelled) onFrameChange((frameIndex + 1) % frames.length)
        }, 480)
        m.once('render', () => {
          playingWaitingRef.current = false
          window.clearTimeout(timer)
          if (!cancelled) window.setTimeout(() => { if (!cancelled) onFrameChange((frameIndex + 1) % frames.length) }, 220)
        })
      } else {
        window.setTimeout(() => { if (!cancelled) onFrameChange((frameIndex + 1) % frames.length) }, 520)
      }
    }
    const t = window.setTimeout(scheduleNext, 60)
    return () => { cancelled = true; playingWaitingRef.current = false; window.clearTimeout(t) }
  }, [playing, frames.length, frameIndex, onFrameChange])

  useEffect(() => {
    const m = current.current
    if (!m || !m.getLayer('fai-flat')) return
    const visible = dataMode !== 'clean'
    m.setLayoutProperty('fai-hit', 'visibility', visible ? 'visible' : 'none')
    m.setLayoutProperty('fai-missing', 'visibility', visible ? 'visible' : 'none')
    m.setLayoutProperty('fai-flat', 'visibility', visible && !extrude ? 'visible' : 'none')
    m.setLayoutProperty('fai-extrude', 'visibility', visible && extrude ? 'visible' : 'none')
    m.setLayoutProperty('fai-border', 'visibility', visible ? 'visible' : 'none')
  }, [dataMode, extrude])

  function flyToView(id: 'basin' | 'north' | 'cell' | 'topdown' | 'xishan') {
    setPreset(id)
    const m = current.current
    if (!m) return
    const dur = prefersReducedMotion() ? 0 : 180
    if (id === 'basin') {
      m.fitBounds([[102.58, 24.66], [102.81, 25.02]], { padding: 36, pitch: pitch ? 28 : 0, bearing: 0, duration: dur })
      return
    }
    if (id === 'cell') {
      const targetId = picked?.kind === 'cell' ? picked.id : activeLayer.cells[0]?.id
      const cell = activeLayer.cells.find((c) => c.id === targetId) ?? activeLayer.cells[0]
      if (cell) {
        setPicked({ kind: 'cell', id: cell.id })
        m.easeTo({ center: polygonCenter(cell.polygon), zoom: 14.0, pitch: pitch ? 34 : 0, bearing: -8, duration: dur })
      }
      return
    }
    if (id === 'topdown') {
      setPitch(false)
      m.easeTo({ pitch: 0, bearing: 0, duration: dur })
      return
    }
    if (id === 'xishan') {
      setPitch(true)
      m.easeTo({ center: [102.668, 24.972], zoom: 12.8, pitch: 52, bearing: -77, duration: dur })
      return
    }
    const item = LAKE_VIEW_PRESETS.find((p) => p.id === id)!
    m.jumpTo({ center: item.center, zoom: item.zoom, pitch: pitch ? item.pitch : 0, bearing: item.bearing })
  }

  function focusSite(siteId: string) {
    const site = sites.find((s) => s.id === siteId)
    if (!site) return
    setPreset('site-' + siteId)
    if (current.current) {
      current.current.easeTo({ center: site.center as [number, number], zoom: 13.6, pitch: pitch ? 34 : 0, bearing: 0, duration: prefersReducedMotion() ? 0 : 180 })
      triggerSiteLoad(site.id, current.current)
    }
  }

  function locatePeak() {
    if (dataMode === 'clean') setDataMode('fai')
    const targetMode = dataMode === 'clean' ? 'fai' : dataMode
    let bestId = '', bestPoly: [number, number][] = [], bestScore = -Infinity
    if (targetMode === 'shore') {
      const sIdx = Math.max(0, shoreFrames.indexOf(frameLabel) >= 0 ? shoreFrames.indexOf(frameLabel) : shoreFrames.length - 1)
      for (const c of shoreCells) {
        const v = (c.ndvi ?? c.level)?.[sIdx]
        if (v != null && Number.isFinite(v) && v > bestScore) { bestScore = v; bestId = c.id; bestPoly = c.polygon }
      }
    } else {
      for (const c of cells) {
        if (targetMode === 'recurrent' && c.status !== 'recurrent') continue
        const v = c.level[frameIndex]
        if (v != null && Number.isFinite(v) && v > bestScore) { bestScore = v; bestId = c.id; bestPoly = c.polygon }
      }
    }
    if (!bestId || !bestPoly.length) return
    setPicked({ kind: 'cell', id: bestId })
    current.current?.easeTo({ center: polygonCenter(bestPoly), zoom: 14.0, pitch: pitch ? 34 : 0, bearing: -8, duration: prefersReducedMotion() ? 0 : 180 })
  }

  function saveSnapshotPng() {
    const glCanvas = current.current?.getCanvas()
    if (!glCanvas) return
    try {
      const out = document.createElement('canvas')
      out.width = glCanvas.width; out.height = glCanvas.height
      const ctx = out.getContext('2d')!
      ctx.drawImage(glCanvas, 0, 0)
      const stripH = Math.max(34, Math.round(out.height * 0.055))
      ctx.fillStyle = 'rgba(21,46,49,0.9)'
      ctx.fillRect(0, out.height - stripH, out.width, stripH)
      ctx.fillStyle = '#f4f6f2'
      ctx.font = `600 ${Math.max(12, Math.round(stripH * 0.42))}px sans-serif`
      ctx.fillText(`滇池水华 3D 核查定位 · ${frameLabel} · Z ${hud.zoom.toFixed(2)}（250 m 格网原值，参考水体 2021）`, 16, out.height - Math.round(stripH * 0.32))
      out.toBlob((blob) => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a'); a.href = url; a.download = `滇池3D核查-${frameLabel}.png`; a.click()
        setTimeout(() => URL.revokeObjectURL(url), 4000)
        setShotNotice('已下载存证图'); setTimeout(() => setShotNotice(''), 2400)
      }, 'image/png')
    } catch {}
  }

  const measureMeters = measurePts.length === 2 ? haversineMeters(measurePts[0], measurePts[1]) : null
  const degradedList = [...overviewStatus.notes, ...Object.values(siteDegraded)]

  // Fallback interactive SVG extent
  const svgView = useMemo(() => {
    const allPts = cells.flatMap((c) => c.polygon)
    const minLon = allPts.length ? Math.min(...allPts.map((p) => p[0])) - 0.015 : 102.58
    const maxLon = allPts.length ? Math.max(...allPts.map((p) => p[0])) + 0.015 : 102.83
    const minLat = 24.66
    const maxLat = allPts.length ? Math.max(...allPts.map((p) => p[1])) + 0.015 : 25.02
    const W = 520, H = 620
    const proj = (lon: number, lat: number): [number, number] => [
      ((lon - minLon) / (maxLon - minLon || 1)) * W,
      ((maxLat - lat) / (maxLat - minLat || 1)) * H,
    ]
    return { W, H, proj }
  }, [cells])

  useEffect(() => {
    if (!fallback) return
    void loadWaterReference(new AbortController().signal).then((refGeo) => { if (refGeo) setWaterGeo(refGeo) }).catch(() => {})
  }, [fallback])

  const rightEvidencePanel = (
    <aside className="dc-obs-panel" aria-label="三维核查证据栏">
      <div className="dc-obs-panel-head">
        <strong>格网定位与实测读数</strong>
        <div className="dc-row" style={{ gap: 6 }}>
          {onBack && <button type="button" className="claim-sheet-btn" onClick={onBack}>返回核查原句</button>}
          {onOpenFieldData && <button type="button" onClick={onOpenFieldData}>另看三个样区的影像</button>}
        </div>
      </div>

      <div className="dc-obs-dates" role="group" aria-label="时间口径分别标注">
        <div>
          <small>当前{activeLayer.kind === 'shore' ? '岸带格期（200 m）' : '格网期次（250 m）'}</small>
          <b>{activeLayer.activeDateLabel}</b>
          <span>当期有效 <strong>{frameCounts.valid}</strong> / {frameCounts.total} · 缺测 <strong>{frameCounts.missing}</strong></span>
        </div>
        {activeReport && <div>
          <small>月报评价期（第 3.1 节）</small>
          <b>{activeReport.report.month}{activeReport.exact ? ' · 同月对照' : '（当前非当月，取最近一期）'}</b>
          <span>全湖 {activeReport.report.conditions['全湖']} · 草海 {activeReport.report.conditions['草海']} · <a href={activeReport.report.sourceUrl} target="_blank" rel="noreferrer">查看原文</a></span>
        </div>}
        <div>
          <small>参考水体年份（仅定位）</small>
          <b>ESA WorldCover 2021</b>
          <span>非当前水位或法定岸线；南部非研究区不铺格</span>
        </div>
      </div>

      <div className="dc-obs-panel-section">
        <div className="dc-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <label htmlFor="dc-cell-jump" style={{ fontSize: 12.5, fontWeight: 600 }}>按{activeLayer.prefix}定位（{activeLayer.cells.length} 格）</label>
          <select id="dc-cell-jump" aria-label={`按${activeLayer.prefix}选择`} value={picked?.kind === 'cell' && activeLayer.cells.some((c) => c.id === picked.id) ? picked.id : ''} onChange={(e) => {
            const id = e.target.value
            setPicked({ kind: 'cell', id })
            const cell = activeLayer.cells.find((c) => c.id === id)
            if (cell && current.current) {
              setPreset('cell')
              current.current.easeTo({ center: polygonCenter(cell.polygon), zoom: 14.0, pitch: pitch ? 34 : 0, duration: prefersReducedMotion() ? 0 : 180 })
            }
          }}>
            {activeLayer.cells.map((c) => <option key={c.id} value={c.id}>{c.id} · {sectorLabel(c.sector)}</option>)}
          </select>
        </div>

        {pickedDetails ? (
          pickedDetails.kind === 'field' ? (
            <div className="dc-obs-cell-card">
              <strong>{pickedDetails.id} · {pickedDetails.sector}</strong>
              <p>{pickedDetails.subtitle}</p>
              <small>来源：{pickedDetails.status}</small>
              <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(pickedDetails.citation); setCopiedCite(true); setTimeout(() => setCopiedCite(false), 2000) } catch {} }}>
                {copiedCite ? <><Check size={12} /> 已复制引文</> : <><Copy size={12} /> 复制引文</>}
              </button>
            </div>
          ) : (
            <div className="dc-obs-cell-card">
              <div className="dc-row" style={{ justifyContent: 'space-between' }}>
                <strong>{pickedDetails.prefix} {pickedDetails.id} · {pickedDetails.sector}</strong>
                <small>{pickedDetails.statusText}</small>
              </div>
              <div className="dc-obs-val">{pickedDetails.metricName} = <b>{pickedDetails.formattedValue}</b></div>
              {pickedDetails.saturated && <small className="dc-obs-warn-note">数值超出固定色标 ±0.020 上限（图面饱和显示，上方仍保留原始精确读数）</small>}
              <small>{pickedDetails.totalCount} 期有效 {pickedDetails.validCount} / 缺测 {pickedDetails.missingCount}{pickedDetails.coverage != null ? ` · 覆盖 ${pickedDetails.coverage.toFixed(1)}%` : ''}</small>
              {pickedDetails.sparkSegments.length > 0 && <>
                <svg className="dc-obs-sparkline" viewBox="0 0 240 46" aria-label="全期走势迷你折线图（缺测断开不连线）">
                  <line x1="6" y1="23" x2="234" y2="23" stroke="rgba(80,103,105,0.28)" strokeDasharray="3 3" strokeWidth="1" />
                  {pickedDetails.sparkSegments.map((pts, si) => (
                    <polyline key={si} fill="none" stroke="#006557" strokeWidth="1.6" points={pts} />
                  ))}
                  {pickedDetails.curY != null && <>
                    <line x1={pickedDetails.curX} y1="3" x2={pickedDetails.curX} y2="43" stroke="#9d371c" strokeWidth="1" strokeDasharray="2 2" />
                    <circle cx={pickedDetails.curX} cy={pickedDetails.curY} r="3.4" fill="#9d371c" />
                  </>}
                </svg>
                <small style={{ color: 'var(--ui-muted)' }}>首个有效月 2017-12 · 缺测保持断开不插值</small>
              </>}
              <div className="dc-row" style={{ gap: 6, marginTop: 6 }}>
                <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(pickedDetails.citation); setCopiedCite(true); setTimeout(() => setCopiedCite(false), 2000) } catch {} }}>
                  {copiedCite ? <><Check size={12} /> 已复制引文</> : <><Copy size={12} /> 复制引文</>}
                </button>
                {onInspectCell && !pickedDetails.isShore && (
                  <button type="button" onClick={() => onInspectCell(pickedDetails.id, frameIndex)}>写进核查页</button>
                )}
                {onOpenRemotePixel && !pickedDetails.isShore && frameLabel === '2025-12' && (
                  <button type="button" className="claim-sheet-btn" onClick={() => onOpenRemotePixel({
                    areaName: pickedDetails.sector === '外海北岸' ? '海埂北岸' : '草海',
                    cellId: pickedDetails.id,
                    zoomMode: 'x8',
                  })}>核对同景像元 →</button>
                )}
              </div>
            </div>
          )
        ) : <p style={{ fontSize: 13, margin: 0 }}>点击地图格网或在上方下拉框选择一个格号读取实测原值。</p>}
      </div>

      <div className="dc-obs-panel-section">
        <div className="dc-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12.5 }}>地形垂直夸张</span>
          <div className="dc-compare-switch" role="group" aria-label="地形垂直夸张倍数">
            <button type="button" aria-pressed={exaggeration === 1} onClick={() => setExaggeration(1)}>1×</button>
            <button type="button" aria-pressed={exaggeration === 1.6} onClick={() => setExaggeration(1.6)}>1.6×</button>
          </div>
        </div>
        <small style={{ color: 'var(--ui-muted)' }}>地形高程仅作位置参照，不代表湖深（1× 真实地形，1.6× 轻微增强）。</small>
      </div>

      <div className="dc-obs-panel-section">
        <small style={{ fontWeight: 600 }}>{activeLayer.legendTitle}</small>
        <div className="dc-obs-legend-inline">
          <span>{activeLayer.domainLabels[0]}</span>
          <span className="dc-obs-legend-bar" style={{ background: activeLayer.legendGradient }} aria-hidden="true" />
          <span>{activeLayer.domainLabels[1]}</span>
        </div>
        <div className="dc-obs-legend-swatches">
          <span><i className="dc-hatch-swatch" aria-hidden="true" /> 缺测（斜纹，不补零）</span>
          <span>{activeLayer.swatchEmptyNote}</span>
        </div>
      </div>

      {degradedList.length > 0 && (
        <div className="dc-obs-degraded" role="status">
          {degradedList.map((n, i) => <small key={i}>{n}</small>)}
          {!overviewStatus.loading && !overviewStatus.imageryOk && (
            <button type="button" style={{ marginTop: 6 }} onClick={() => setOverviewRetryTick((n) => n + 1)}>重试加载底图</button>
          )}
        </div>
      )}
    </aside>
  )

  return (
    <section
      className="dc-obs-shell"
      ref={stageRef}
      data-fullscreen={fullscreen || undefined}
      data-picked={picked?.id || undefined}
      data-stage-selection-ready={fallback ? '0' : undefined}
      data-map-ready={fallback ? 'fallback' : undefined}
      aria-label="三维滇池数字孪生观测台"
    >
      <div className="dc-obs-stage">
        {fallback ? (
          <div className="dc-obs-2d-fallback" data-testid="terrain-2d-fallback">
            <div className="dc-obs-status-banner" role="status">
              <strong>{fallbackMsg || '底图失败：已切到可读数的二维图'}</strong>
              <small>所有 281 个北岸格网仍可点选与键盘切换读数</small>
              {webglSupported && <button type="button" onClick={() => { setFallback(false); setFallbackMsg('') }}>重试三维视图</button>}
            </div>
            <svg viewBox={`0 0 ${svgView.W} ${svgView.H}`} className="dc-obs-2d-svg" role="img" aria-label="滇池 281 格网二维可读数退路图">
              <defs>
                <pattern id="dc-svg-missing-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="8" height="8" fill="rgba(80,103,105,0.12)" />
                  <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(80,103,105,0.65)" strokeWidth="2" />
                </pattern>
              </defs>
              {waterGeo?.features?.map((f, fi) => {
                if (f.geometry.type !== 'Polygon') return null
                const d = f.geometry.coordinates.map((ring) =>
                  'M' + ring.map((pt) => { const [x, y] = svgView.proj(pt[0], pt[1]); return `${x.toFixed(1)},${y.toFixed(1)}` }).join('L') + 'Z'
                ).join(' ')
                return <path key={fi} d={d} fill="rgba(116,174,191,0.28)" stroke="#6d99a6" strokeWidth="1" />
              })}
              {cells.map((c) => {
                const v = c.level[frameIndex]
                const hasV = v != null && Number.isFinite(v)
                const pts = c.polygon.map((p) => { const [x, y] = svgView.proj(p[0], p[1]); return `${x.toFixed(1)},${y.toFixed(1)}` }).join(' ')
                const isSel = picked?.kind === 'cell' && picked.id === c.id
                return (
                  <polygon
                    key={c.id}
                    points={pts}
                    tabIndex={0}
                    role="button"
                    aria-label={`${c.id} ${sectorLabel(c.sector)} ${hasV ? formatRawValue(v!) : '缺测'}`}
                    fill={hasV ? colorForFixedFai(v!) : 'url(#dc-svg-missing-hatch)'}
                    fillOpacity={hasV ? 0.85 : 0.9}
                    stroke={isSel ? '#ac401c' : 'rgba(21,46,49,0.45)'}
                    strokeWidth={isSel ? 2.8 : 0.7}
                    onClick={() => setPicked({ kind: 'cell', id: c.id })}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked({ kind: 'cell', id: c.id }) } }}
                  />
                )
              })}
            </svg>
          </div>
        ) : sites.length ? (
          <div ref={surface} className="dc-obs-canvas" data-pitch={pitch} />
        ) : (
          <p style={{ padding: '24px' }}>西山—滇池本地地形包尚未接入。</p>
        )}

        {!fallback && (
          <>
            <div className="dc-obs-hud-top">
              <div className="dc-obs-pill-group" role="group" aria-label="视角预设与观察方式">
                <button type="button" aria-pressed={preset === 'basin'} onClick={() => flyToView('basin')}>全湖</button>
                <button type="button" aria-pressed={preset === 'north'} onClick={() => flyToView('north')}>北岸格网</button>
                <button type="button" aria-pressed={preset === 'cell'} onClick={() => flyToView('cell')}>当前格</button>
                <button type="button" aria-pressed={!pitch} onClick={() => {
                  if (pitch) flyToView('topdown')
                  else {
                    setPitch(true)
                    current.current?.easeTo({ pitch: 34, bearing: preset === 'xishan' ? -77 : -8, duration: prefersReducedMotion() ? 0 : 180 })
                  }
                }}>{pitch ? '切到俯视 0°' : '三维地形 34°'}</button>
                <button type="button" aria-pressed={preset === 'xishan'} onClick={() => flyToView('xishan')}>望西山</button>
                <button ref={layerTriggerRef} type="button" aria-expanded={layerMenuOpen} onClick={() => setLayerMenuOpen((v) => !v)}><Layers size={13} /> 图层与工具</button>
              </div>
              {layerMenuOpen && (
                <div ref={layerPopoverRef} className="dc-obs-layer-popover" role="region" aria-label="三维叠加图层与局部近景">
                  <div className="dc-obs-pop-head">
                    <strong>图层与工具</strong>
                    <button type="button" className="dc-obs-pop-close" aria-label="关闭图层与工具" onClick={() => { setLayerMenuOpen(false); layerTriggerRef.current?.focus() }}><X size={16} /></button>
                  </div>
                  <div className="dc-obs-pop-actions" style={{ borderTop: 0, paddingTop: 0 }}>
                    {sites.map((s) => (
                      <button key={s.id} type="button" onClick={() => { focusSite(s.id); setLayerMenuOpen(false) }}>{s.name}近景</button>
                    ))}
                  </div>
                  <select className="dc-obs-select" aria-label="三维数据视图" value={dataMode} onChange={(e) => setDataMode(e.target.value as LakeDataMode)}>
                    <option value="fai">单月 FAI</option>
                    <option value="diff">{compareYears.base}→{compareYears.target} 变化</option>
                    <option value="recurrent">反弹重点 ({recurrentCount}格)</option>
                    {shoreCells.length > 0 && <option value="shore">岸带 NDVI ({shoreCells.length}格)</option>}
                    <option value="clean">纯地形底图</option>
                  </select>
                  <label><input type="checkbox" checked={extrude} disabled={dataMode === 'clean'} onChange={(e) => setExtrude(e.target.checked)} /> 3D 柱体高度显示</label>
                  <label><input type="checkbox" checked={showHydrology} onChange={(e) => setShowHydrology(e.target.checked)} /> 河网与流域边界</label>
                  <label><input type="checkbox" checked={showWind} onChange={(e) => setShowWind(e.target.checked)} /> 风向漂移箭头</label>
                  <label><input type="checkbox" checked={showFieldPoints} onChange={(e) => setShowFieldPoints(e.target.checked)} /> 本单位实测点 ({fieldPoints.length})</label>
                  <label><input type="checkbox" checked={showOnlineSat} onChange={(e) => setShowOnlineSat(e.target.checked)} /> 在线高清卫星（按需加载）</label>
                  <div className="dc-obs-pop-actions">
                    <button type="button" onClick={locatePeak}><Flame size={12} /> 定位当期高值</button>
                    <button type="button" aria-pressed={measureOn} onClick={() => setMeasureOn((v) => { if (v) setMeasurePts([]); return !v })}><Ruler size={12} /> 两点测距</button>
                    <button type="button" onClick={saveSnapshotPng}><Camera size={12} /> 导出存证图</button>
                    <button type="button" onClick={() => setAtmosphere((m) => (m === 'daylight' ? 'dark' : 'daylight'))}>{atmosphere === 'daylight' ? '暗色底图' : '浅色晴昼'}</button>
                  </div>
                </div>
              )}
            </div>

            {overNativeZoom && (
              <div className="dc-obs-zoom-warn" role="status">
                已到原图精度（全湖 z13 / 局部 z16），放大仅查看 250 m 格网边界。
              </div>
            )}

            <div className="dc-obs-tools" aria-label="三维控制">
              <button type="button" title="正北朝向" aria-label="正北朝向" onClick={() => current.current?.easeTo({ bearing: 0, duration: prefersReducedMotion() ? 0 : 180 })}><Compass size={16} style={{ transform: `rotate(${-hud.bearing}deg)` }} /></button>
              <button type="button" title="复位北岸格网" aria-label="复位北岸格网" onClick={() => flyToView('north')}><LocateFixed size={16} /></button>
              <button type="button" title="放大" aria-label="放大" onClick={() => current.current?.zoomIn({ duration: prefersReducedMotion() ? 0 : 150 })}><Plus size={16} /></button>
              <button type="button" title="缩小" aria-label="缩小" onClick={() => current.current?.zoomOut({ duration: prefersReducedMotion() ? 0 : 150 })}><Minus size={16} /></button>
              <button type="button" title={fullscreen ? '退出全屏' : '全屏观测'} aria-label={fullscreen ? '退出全屏' : '全屏观测'} onClick={() => { if (fullscreen) void document.exitFullscreen(); else void stageRef.current?.requestFullscreen?.() }}><Maximize size={15} /></button>
            </div>

            {(measureOn || measureMeters != null) && (
              <div className="dc-obs-measure-pill" role="status">
                <span>{measureMeters != null ? `两点距离：${measureMeters >= 1000 ? `${(measureMeters / 1000).toFixed(2)} km` : `${Math.round(measureMeters)} m`}` : measurePts.length === 1 ? '请点选第 2 个测量点' : '测距已开启：点选地图两点'}</span>
                <button type="button" onClick={() => { setMeasurePts([]); setMeasureOn(false) }}>退出</button>
              </div>
            )}
            {shotNotice && <div className="dc-obs-measure-pill" role="status">{shotNotice}</div>}

            <div className="dc-obs-telemetry">
              <span><Mountain size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} /><b>{frameLabel}</b></span>
              <span>Z <b>{hud.zoom.toFixed(2)}</b></span>
              <span>倾角 <b>{hud.pitch}°</b></span>
              {Math.abs(((hud.bearing + 180) % 360) - 180) > 35 && <span>西向透视 · 北在右侧</span>}
              {activeSiteName && <span>当前视野：{activeSiteName}</span>}
              {picked?.kind === 'cell' && <span>已选格网：{picked.id}</span>}
            </div>
          </>
        )}

        {frames.length > 0 && onFrameChange && (
          <div className="dc-obs-timebar" role="group" aria-label="三维月度时序演变">
            <button type="button" aria-label={playing ? '暂停月度演变' : '播放月度演变'} onClick={() => setPlaying((v) => !v)}>{playing ? <Pause size={13} /> : <Play size={13} />}{playing ? '暂停' : '回放'}</button>
            <button type="button" aria-label="三维上一期" disabled={frameIndex <= 0} onClick={() => { setPlaying(false); onFrameChange(Math.max(0, frameIndex - 1)) }}>‹</button>
            <input type="range" min={0} max={frames.length - 1} value={Math.min(frameIndex, frames.length - 1)} aria-label="三维观测月份滑块" onChange={(e) => { setPlaying(false); onFrameChange(+e.target.value) }} />
            <button type="button" aria-label="三维下一期" disabled={frameIndex >= frames.length - 1} onClick={() => { setPlaying(false); onFrameChange(Math.min(frames.length - 1, frameIndex + 1)) }}>›</button>
            <strong>{frameLabel}</strong>
          </div>
        )}
      </div>

      {rightEvidencePanel}
    </section>
  )
}
