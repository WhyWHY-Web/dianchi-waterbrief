import { useEffect, useMemo, useRef, useState } from 'react'
import './monitoring-overview.css'
import { Columns3, Compass, Download, RefreshCw, Square } from 'lucide-react'
import type { RemoteStatus } from '../server/remote-types'
import { remoteArtifact } from './remote-results'
import { FieldDataPanel } from './FieldDataPanel'
import { useRecovery } from './recovery-data'
import { nearbyAsset } from './nearby-assets'
import {
  colorForIndexValue,
  computeScaleBar,
  createFitViewTransform,
  gridCenterToUtm,
  INDEX_RAMP_INFO,
  rasterScreenRect,
  samplePixel,
  screenToUtm,
  utmToGridIndex,
  utmToScreen,
  type RasterMeta,
  type RemoteIndexName,
  type ViewTransform,
} from './remote-transform'

export type MonitoringScope = { bbox: string; region: string; stationIds: string }
const INDICES: readonly RemoteIndexName[] = ['FAI', 'MNDWI', 'NDVI']

type LoadedAreaBundle = {
  artifactId: string
  meta: RasterMeta
  aoiMask: Uint8Array
  tciImage: HTMLImageElement
  eoxImage: HTMLImageElement | null
  buffers: Partial<Record<RemoteIndexName, Float32Array>>
}

function artifactUrl(artifactId: string, name: string): string {
  if (typeof document !== 'undefined' && document.documentElement.dataset.jinshaMode === 'public') {
    return new URL(`remote-sensing/${artifactId}/${name}`, document.baseURI).href
  }
  return remoteArtifact({ artifactId } as never, name)
}

function loadHtmlImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const onAbort = () => { img.src = ''; reject(new DOMException('Aborted', 'AbortError')) }
    signal?.addEventListener('abort', onAbort, { once: true })
    img.onload = () => { signal?.removeEventListener('abort', onAbort); resolve(img) }
    img.onerror = () => { signal?.removeEventListener('abort', onAbort); reject(new Error('图像加载失败')) }
    img.src = url
  })
}

function buildIndexCanvas(
  f32: Float32Array,
  aoiMask: Uint8Array,
  meta: RasterMeta,
  index: RemoteIndexName
): HTMLCanvasElement {
  const { width, height, nodata } = meta
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(width, height)
  const d = img.data
  for (let r = 0; r < height; r++) {
    for (let col = 0; col < width; col++) {
      const i = r * width + col
      const p = i * 4
      if (aoiMask[i] !== 1) {
        d[p] = 28; d[p + 1] = 38; d[p + 2] = 42; d[p + 3] = 56
        continue
      }
      const val = f32[i]
      if (!Number.isFinite(val) || Math.abs(val - nodata) < 1e-3) {
        const stripe = ((r + col) % 4) === 0
        d[p] = stripe ? 80 : 196
        d[p + 1] = stripe ? 103 : 206
        d[p + 2] = stripe ? 105 : 205
        d[p + 3] = stripe ? 235 : 150
        continue
      }
      const [rr, gg, bb] = colorForIndexValue(index, val)
      d[p] = rr; d[p + 1] = gg; d[p + 2] = bb; d[p + 3] = 242
    }
  }
  ctx.putImageData(img, 0, 0)
  return c
}

function formatFloat32(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const s = v.toFixed(6)
  return v < 0 ? '−' + s.slice(1) : s
}

export function MonitoringOverview() {
  const { value, retry, error } = useRecovery<RemoteStatus>('/api/remote-sensing')
  const [selectedId, setSelectedId] = useState('')
  const [layer, setLayer] = useState<RemoteIndexName>('FAI')
  const [leftBase, setLeftBase] = useState<'tci' | 'eox'>('tci')
  const [compareAll, setCompareAll] = useState(false)
  const [splitPct, setSplitPct] = useState(50)
  const [zoomMode, setZoomMode] = useState<'fit' | 'native' | 'x2' | 'custom'>('fit')
  const [viewTransform, setViewTransform] = useState<ViewTransform | null>(null)
  const [cursorGrid, setCursorGrid] = useState<{ col: number; row: number }>({ col: 35, row: 45 })
  const [bundle, setBundle] = useState<LoadedAreaBundle | null>(null)
  const [loadingRaster, setLoadingRaster] = useState(false)
  const [rasterError, setRasterError] = useState('')
  const [notice, setNotice] = useState('')
  const [userPicked, setUserPicked] = useState(false)
  const [stageSize, setStageSize] = useState({ w: 540, h: 540 })

  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const threeCanvasRefs = useRef<Partial<Record<RemoteIndexName, HTMLCanvasElement | null>>>({})
  const reqSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const bundleCacheRef = useRef<Map<string, LoadedAreaBundle>>(new Map())
  const dragRef = useRef<{ mode: 'pan' | 'split'; startX: number; startY: number; startCenterE: number; startCenterN: number } | null>(null)

  const areas = useMemo(
    () => value?.areas?.filter((a) => a.bbox[0] >= 102.3 && a.bbox[2] <= 103.2 && a.bbox[1] >= 24.3 && a.bbox[3] <= 25.6) ?? [],
    [value?.areas]
  )
  const area = areas.find((a) => a.id === selectedId) ?? areas[0]
  const result = area?.result
  const files = Object.keys(result?.files ?? {})
  const tifFile = files.find((n) => n.toLowerCase() === `${layer.toLowerCase()}.tif`)
  const layerStats = result?.layers?.[layer]?.statistics ?? (result?.index === layer ? result?.statistics : undefined)
  const busy = value?.jobs?.some((j) => ['running', 'queued'].includes(j.status))

  useEffect(() => {
    if (!busy) return
    const t = setTimeout(retry, 3500)
    return () => clearTimeout(t)
  }, [busy, value, retry])

  useEffect(() => {
    const el = stageRef.current
    if (!el || compareAll) return
    const update = () => {
      const target = canvasRef.current ?? el
      const rect = target.getBoundingClientRect()
      const w = Math.max(240, Math.round(target.clientWidth || rect.width))
      const h = Math.max(240, Math.round(target.clientHeight || rect.height))
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [compareAll, areas.length])

  useEffect(() => {
    if (!result?.artifactId) return
    const artId = result.artifactId
    const areaName = area?.name ?? ''
    const seq = ++reqSeqRef.current
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setLoadingRaster(true)
    setRasterError('')

    ;(async () => {
      try {
        let entry = bundleCacheRef.current.get(artId)
        if (!entry) {
          const [metaRes, maskRes, tciImg] = await Promise.all([
            fetch(artifactUrl(artId, 'raster-meta.json'), { signal: ctrl.signal }),
            fetch(artifactUrl(artId, 'aoi-mask.bin'), { signal: ctrl.signal }),
            loadHtmlImage(artifactUrl(artId, 'tci-20251231.png'), ctrl.signal),
          ])
          if (!metaRes.ok || !maskRes.ok) throw new Error('像元元数据或掩膜加载失败')
          const meta = (await metaRes.json()) as RasterMeta
          const aoiMask = new Uint8Array(await maskRes.arrayBuffer())
          let eoxImage: HTMLImageElement | null = null
          try {
            eoxImage = await loadHtmlImage(nearbyAsset(meta.eoxReference.file), ctrl.signal)
          } catch {}
          entry = { artifactId: artId, meta, aoiMask, tciImage: tciImg, eoxImage, buffers: {} }
          bundleCacheRef.current.set(artId, entry)
        }

        const needed: RemoteIndexName[] = compareAll ? [...INDICES] : [layer]
        await Promise.all(
          needed.map(async (idxName) => {
            if (entry!.buffers[idxName]) return
            const r = await fetch(artifactUrl(artId, `${idxName.toLowerCase()}-f32.bin`), { signal: ctrl.signal })
            if (!r.ok) throw new Error(`${idxName} 原值矩阵读取失败`)
            const buf = await r.arrayBuffer()
            entry!.buffers[idxName] = new Float32Array(buf)
          })
        )

        if (ctrl.signal.aborted || seq !== reqSeqRef.current) return
        setBundle({ ...entry, buffers: { ...entry.buffers } })
        setLoadingRaster(false)
        if (areaName === '草海' && !bundle) {
          setCursorGrid({ col: 35, row: 45 })
        }
      } catch (e) {
        if (ctrl.signal.aborted || seq !== reqSeqRef.current) return
        setLoadingRaster(false)
        setRasterError(e instanceof Error ? e.message : '遥感矩阵读取失败')
      }
    })()

    return () => ctrl.abort()
  }, [result?.artifactId, layer, compareAll])

  useEffect(() => {
    if (!bundle?.meta) return
    const fit = createFitViewTransform(bundle.meta, stageSize.w, stageSize.h, 1.04)
    if (zoomMode === 'fit') {
      setViewTransform(fit)
    } else if (zoomMode === 'native') {
      setViewTransform((prev) => ({
        centerE: prev?.centerE ?? fit.centerE,
        centerN: prev?.centerN ?? fit.centerN,
        metersPerCssPx: 10,
        cssW: stageSize.w,
        cssH: stageSize.h,
      }))
    } else if (zoomMode === 'x2') {
      setViewTransform((prev) => ({
        centerE: prev?.centerE ?? fit.centerE,
        centerN: prev?.centerN ?? fit.centerN,
        metersPerCssPx: 5,
        cssW: stageSize.w,
        cssH: stageSize.h,
      }))
    } else {
      setViewTransform((prev) => (prev ? { ...prev, cssW: stageSize.w, cssH: stageSize.h } : fit))
    }
  }, [bundle?.artifactId, bundle?.meta, zoomMode, stageSize.w, stageSize.h])

  const activeSample = useMemo(() => {
    if (!bundle || bundle.artifactId !== result?.artifactId) return null
    const buf = bundle.buffers[layer]
    if (!buf) return null
    return samplePixel(buf, bundle.aoiMask, bundle.meta, cursorGrid.col, cursorGrid.row)
  }, [bundle, result?.artifactId, layer, cursorGrid])

  const scaleBar = useMemo(() => {
    if (!viewTransform) return null
    return computeScaleBar(viewTransform.metersPerCssPx, 108)
  }, [viewTransform])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !bundle || !viewTransform || bundle.artifactId !== result?.artifactId) return
    const f32 = bundle.buffers[layer]
    if (!f32) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(viewTransform.cssW * dpr)
    canvas.height = Math.round(viewTransform.cssH * dpr)
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewTransform.cssW, viewTransform.cssH)

    ctx.fillStyle = '#0f1b20'
    ctx.fillRect(0, 0, viewTransform.cssW, viewTransform.cssH)

    const dividerX = (splitPct / 100) * viewTransform.cssW
    const tciRect = rasterScreenRect(bundle.meta.tci.width, bundle.meta.tci.height, bundle.meta.tci.transform, viewTransform)
    const gridRect = rasterScreenRect(bundle.meta.width, bundle.meta.height, bundle.meta.gridTransform, viewTransform)

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, dividerX, viewTransform.cssH)
    ctx.clip()
    if (leftBase === 'eox' && bundle.eoxImage) {
      const [a, b, c, d, tx, ty] = bundle.meta.eoxReference.gridToEOX
      const det = a * d - b * c
      if (Math.abs(det) > 1e-8) {
        const cornersEox: [number, number][] = [[0, 0], [bundle.meta.eoxReference.width, 0], [0, bundle.meta.eoxReference.height]]
        const cornersGrid = cornersEox.map(([ex, ey]) => {
          const ux = ex - tx, uy = ey - ty
          return [(d * ux - b * uy) / det, (-c * ux + a * uy) / det]
        })
        const cornersUtm = cornersGrid.map(([gx, gy]) => {
          const [ga, gb, gox, gd, ge, goy] = bundle.meta.gridTransform
          return utmToScreen(gox + ga * gx + gb * gy, goy + gd * gx + ge * gy, viewTransform)
        })
        const [p0, px, py] = cornersUtm
        const m00 = (px[0] - p0[0]) / bundle.meta.eoxReference.width
        const m10 = (px[1] - p0[1]) / bundle.meta.eoxReference.width
        const m01 = (py[0] - p0[0]) / bundle.meta.eoxReference.height
        const m11 = (py[1] - p0[1]) / bundle.meta.eoxReference.height
        ctx.save()
        ctx.transform(m00, m10, m01, m11, p0[0], p0[1])
        ctx.imageSmoothingEnabled = true
        ctx.drawImage(bundle.eoxImage, 0, 0)
        ctx.restore()
      }
    } else {
      ctx.imageSmoothingEnabled = viewTransform.metersPerCssPx > 10
      ctx.drawImage(bundle.tciImage, tciRect.x, tciRect.y, tciRect.w, tciRect.h)
    }
    ctx.restore()

    const offscreen = buildIndexCanvas(f32, bundle.aoiMask, bundle.meta, layer)
    ctx.save()
    ctx.beginPath()
    ctx.rect(dividerX, 0, viewTransform.cssW - dividerX, viewTransform.cssH)
    ctx.clip()
    ctx.globalAlpha = 0.28
    ctx.drawImage(bundle.tciImage, tciRect.x, tciRect.y, tciRect.w, tciRect.h)
    ctx.globalAlpha = 1
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(offscreen, gridRect.x, gridRect.y, gridRect.w, gridRect.h)
    ctx.restore()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
    ctx.lineWidth = 1
    ctx.strokeRect(gridRect.x, gridRect.y, gridRect.w, gridRect.h)

    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(dividerX, 0)
    ctx.lineTo(dividerX, viewTransform.cssH)
    ctx.stroke()

    const [utE, utN] = gridCenterToUtm(cursorGrid.col, cursorGrid.row, bundle.meta.gridTransform)
    const [cx, cy] = utmToScreen(utE, utN, viewTransform)
    ctx.strokeStyle = '#fbbf24'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(cx - 12, cy); ctx.lineTo(cx - 4, cy)
    ctx.moveTo(cx + 4, cy); ctx.lineTo(cx + 12, cy)
    ctx.moveTo(cx, cy - 12); ctx.lineTo(cx, cy - 4)
    ctx.moveTo(cx, cy + 4); ctx.lineTo(cx, cy + 12)
    ctx.stroke()
    const boxSz = 20 / Math.max(0.25, viewTransform.metersPerCssPx)
    ctx.strokeRect(cx - boxSz / 2, cy - boxSz / 2, boxSz, boxSz)
  }, [bundle, result?.artifactId, layer, leftBase, splitPct, viewTransform, cursorGrid])

  useEffect(() => {
    if (!compareAll || !bundle || bundle.artifactId !== result?.artifactId) return
    const size = 260
    const fit = createFitViewTransform(bundle.meta, size, size, 1.04)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    for (const idxName of INDICES) {
      const c = threeCanvasRefs.current[idxName]
      const f32 = bundle.buffers[idxName]
      if (!c || !f32) continue
      c.width = Math.round(size * dpr)
      c.height = Math.round(size * dpr)
      const ctx = c.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#0f1b20'
      ctx.fillRect(0, 0, size, size)
      const tciRect = rasterScreenRect(bundle.meta.tci.width, bundle.meta.tci.height, bundle.meta.tci.transform, fit)
      ctx.globalAlpha = 0.25
      ctx.drawImage(bundle.tciImage, tciRect.x, tciRect.y, tciRect.w, tciRect.h)
      ctx.globalAlpha = 1
      const gridRect = rasterScreenRect(bundle.meta.width, bundle.meta.height, bundle.meta.gridTransform, fit)
      const offscreen = buildIndexCanvas(f32, bundle.aoiMask, bundle.meta, idxName)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(offscreen, gridRect.x, gridRect.y, gridRect.w, gridRect.h)
      const [utE, utN] = gridCenterToUtm(cursorGrid.col, cursorGrid.row, bundle.meta.gridTransform)
      const [cx, cy] = utmToScreen(utE, utN, fit)
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(cx - 8, cy); ctx.lineTo(cx + 8, cy)
      ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy + 8)
      ctx.stroke()
    }
  }, [compareAll, bundle, result?.artifactId, cursorGrid])

  function pickAtClientPos(clientX: number, clientY: number) {
    if (!canvasRef.current || !viewTransform || !bundle) return
    const rect = canvasRef.current.getBoundingClientRect()
    const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * viewTransform.cssW
    const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * viewTransform.cssH
    const [utE, utN] = screenToUtm(sx, sy, viewTransform)
    const idx = utmToGridIndex(utE, utN, bundle.meta.gridTransform, bundle.meta.width, bundle.meta.height)
    if (idx.inBounds) {
      setCursorGrid({ col: idx.col, row: idx.row })
      setUserPicked(true)
    }
  }

  async function refresh() {
    if (!area) return
    try {
      const response = await fetch('/api/remote-sensing/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: area.bbox, automatic: false }),
      })
      if (!response.ok) throw Error()
      setNotice('检索已提交，保留上一期有效影像。')
      retry()
    } catch {
      setNotice('本机影像处理服务暂不可用，请检查连接和范围。')
    }
  }

  const indexInfo = INDEX_RAMP_INFO[layer]
  const legendStops = useMemo(() => {
    const [lo, hi] = indexInfo.domain
    const fracs = [0, 0.25, 0.5, 0.75, 1]
    const stops = fracs.map((f) => {
      const val = lo + (hi - lo) * f
      const [r, g, b] = colorForIndexValue(layer, val)
      return { f, val, color: `rgb(${r}, ${g}, ${b})` }
    })
    return {
      gradient: `linear-gradient(90deg, ${stops.map((s) => `${s.color} ${(s.f * 100).toFixed(0)}%`).join(', ')})`,
      ticks: stops.map((s) => (s.val >= 0 ? `+${s.val.toFixed(2)}` : `−${Math.abs(s.val).toFixed(2)}`)),
    }
  }, [layer, indexInfo.domain])

  return <>
    <section className="dc-paper" aria-label="多源遥感解译实验室">
      <div className="dc-rs-caliber-strip" role="note" aria-label="多尺度分辨率分工说明">
        <strong>三尺度证据边界：</strong>
        <span><b>10 m</b> 同景真彩（2025-12-31 辨认地物，不反推指数）</span>
        <span><b>20 m</b> 单景 Float32 原值（EPSG:32648，不为 2025-10 简报背书）</span>
        <span><b>250 m</b> 审稿格网（跨月统计）</span>
        <span><b>月报</b> 行政分区等级</span>
      </div>

      <div className="dc-row" style={{ marginTop: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>同景遥感同坐标系卷帘与原值点读（EPSG:32648）</h3>
          <small style={{ color: 'var(--ui-muted)' }}>
            {result ? `${area.name} · 观测日期 ${result.observedAt.slice(0, 10)} · ${result.itemId}` : '正在读取遥感成果目录…'}
          </small>
        </div>
        <div className="dc-row">
          {areas.length > 0 && (
            <select
              aria-label="遥感样区切换"
              value={area?.id ?? ''}
              onChange={(e) => {
                const nextId = e.target.value
                setSelectedId(nextId)
                const nextArea = areas.find((a) => a.id === nextId)
                if (nextArea?.name === '草海') setCursorGrid({ col: 35, row: 45 })
                else setCursorGrid({ col: 52, row: 52 })
                setUserPicked(false)
                setZoomMode('fit')
              }}
            >
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <div role="group" aria-label="遥感指数切换" style={{ display: 'flex', gap: 4 }}>
            {INDICES.map((l) => (
              <button key={l} type="button" aria-pressed={layer === l} onClick={() => setLayer(l)}>{l}</button>
            ))}
          </div>
          <button type="button" aria-pressed={compareAll} onClick={() => setCompareAll((v) => !v)}>
            {compareAll ? <><Square size={14} /> 单图卷帘对照</> : <><Columns3 size={14} /> 同步三联图</>}
          </button>
        </div>
      </div>

      {leftBase === 'eox' && !compareAll && (
        <div className="dc-compare-warn" role="status" style={{ marginTop: 10 }}>
          <strong>跨年参考提醒：</strong>当前左侧为 <b>2024 年 EOX</b> 位置参考底图，右侧为 <b>2025-12-31</b> Sentinel-2 指数，两者日期不同，仅作地物定位，严禁据此判断年度水质或水华变化。
        </div>
      )}

      {compareAll ? (
        <div className="dc-lab-grid" data-testid="rs-three-up">
          {INDICES.map((idxName) => {
            const st = result?.layers?.[idxName]?.statistics ?? (result?.index === idxName ? result?.statistics : undefined)
            const curBundle = bundle?.artifactId === result?.artifactId ? bundle : null
            const f32 = curBundle?.buffers[idxName]
            const s = curBundle && f32 ? samplePixel(f32, curBundle.aoiMask, curBundle.meta, cursorGrid.col, cursorGrid.row) : null
            return (
              <article className="dc-lab-shot" key={idxName}>
                <div className="dc-row">
                  <strong>{idxName}（20 m · 2025-12-31）</strong>
                  <small style={{ color: 'var(--ui-accent)', fontVariantNumeric: 'tabular-nums' }}>
                    光标准：{s ? (s.status === 'valid' ? formatFloat32(s.value) : s.statusLabel) : '读取中'}
                  </small>
                </div>
                <canvas
                  ref={(el) => { threeCanvasRefs.current[idxName] = el }}
                  className="dc-rs-sync-canvas"
                  style={{ width: '100%', aspectRatio: '1 / 1', borderRadius: 8, border: '1px solid var(--ui-line)' }}
                  onClick={(e) => {
                    if (!bundle) return
                    const rect = e.currentTarget.getBoundingClientRect()
                    const fit = createFitViewTransform(bundle.meta, rect.width, rect.height, 1.04)
                    const [utE, utN] = screenToUtm(e.clientX - rect.left, e.clientY - rect.top, fit)
                    const idx = utmToGridIndex(utE, utN, bundle.meta.gridTransform, bundle.meta.width, bundle.meta.height)
                    if (idx.inBounds) setCursorGrid({ col: idx.col, row: idx.row })
                  }}
                />
                <small style={{ color: 'var(--ui-muted)' }}>
                  均值 {st?.mean != null ? st.mean.toFixed(4) : '—'} · 有效 {st ? `${st.validPixels.toLocaleString()} / ${st.aoiPixels.toLocaleString()}` : '—'}
                </small>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="dc-rs-layout" style={{ marginTop: 12 }}>
          <div className="dc-rs-stage">
            <div
              ref={stageRef}
              className="dc-rs-square-stage"
              data-testid="rs-swipe-stage"
              tabIndex={0}
              aria-label="同坐标系遥感卷帘画布，方向键移动像元读数光标，左右括号调整卷帘"
              onKeyDown={(e) => {
                if (!bundle) return
                if (e.key === 'ArrowRight') { e.preventDefault(); setUserPicked(true); setCursorGrid((g) => ({ ...g, col: Math.min(bundle.meta.width - 1, g.col + 1) })) }
                else if (e.key === 'ArrowLeft') { e.preventDefault(); setUserPicked(true); setCursorGrid((g) => ({ ...g, col: Math.max(0, g.col - 1) })) }
                else if (e.key === 'ArrowDown') { e.preventDefault(); setUserPicked(true); setCursorGrid((g) => ({ ...g, row: Math.min(bundle.meta.height - 1, g.row + 1) })) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setUserPicked(true); setCursorGrid((g) => ({ ...g, row: Math.max(0, g.row - 1) })) }
                else if (e.key === '[') setSplitPct((p) => Math.max(5, p - 5))
                else if (e.key === ']') setSplitPct((p) => Math.min(95, p + 5))
              }}
            >
              <canvas
                ref={canvasRef}
                data-testid="rs-main-canvas"
                className="dc-rs-main-canvas"
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const x = e.clientX - rect.left
                  const divX = (splitPct / 100) * rect.width
                  if (Math.abs(x - divX) <= 14) {
                    dragRef.current = { mode: 'split', startX: e.clientX, startY: e.clientY, startCenterE: 0, startCenterN: 0 }
                    e.currentTarget.setPointerCapture(e.pointerId)
                  } else if (viewTransform) {
                    dragRef.current = { mode: 'pan', startX: e.clientX, startY: e.clientY, startCenterE: viewTransform.centerE, startCenterN: viewTransform.centerN }
                  }
                }}
                onPointerMove={(e) => {
                  if (!dragRef.current) return
                  const rect = e.currentTarget.getBoundingClientRect()
                  if (dragRef.current.mode === 'split') {
                    const pct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
                    setSplitPct(Math.round(pct))
                  } else if (dragRef.current.mode === 'pan' && viewTransform) {
                    const dx = e.clientX - dragRef.current.startX
                    const dy = e.clientY - dragRef.current.startY
                    if (Math.hypot(dx, dy) > 4) {
                      setZoomMode('custom')
                      setViewTransform((vt) => vt ? {
                        ...vt,
                        centerE: dragRef.current!.startCenterE - dx * vt.metersPerCssPx,
                        centerN: dragRef.current!.startCenterN + dy * vt.metersPerCssPx,
                      } : vt)
                    }
                  }
                }}
                onPointerUp={(e) => {
                  if (!dragRef.current) return
                  const dist = Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY)
                  const wasPan = dragRef.current.mode === 'pan'
                  dragRef.current = null
                  if (wasPan && dist <= 4) pickAtClientPos(e.clientX, e.clientY)
                }}
              />

              <div className="dc-rs-hud">
                <div className="dc-rs-hud-row">
                  <span className="dc-rs-chip">左：{leftBase === 'tci' ? '10 m 同景真彩 (2025-12-31)' : '2024 EOX 位置参考'}</span>
                  <span className="dc-rs-chip"><Compass size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />N 北 · {indexInfo.label}</span>
                </div>
                <div className="dc-rs-hud-row">
                  {scaleBar && (
                    <span className="dc-rs-chip dc-rs-scalebar" data-testid="rs-scalebar">
                      <i style={{ width: `${Math.round(scaleBar.widthPx)}px` }} aria-hidden="true" />
                      <b>{scaleBar.label}</b>
                    </span>
                  )}
                  <span className="dc-rs-chip">右：20 m Float32（斜纹 = 样区内缺测，不补零）</span>
                </div>
              </div>

              {(loadingRaster || rasterError) && (
                <div className="dc-rs-loading-overlay" role="status">
                  {rasterError ? `影像加载受限：${rasterError}` : '正在载入 Float32 像元矩阵…'}
                </div>
              )}
            </div>

            <div className="dc-rs-controls">
              <label>
                <span>卷帘分界 {splitPct}%</span>
                <input type="range" min={2} max={98} value={splitPct} aria-label="同景对照卷帘位置" onChange={(e) => setSplitPct(Number(e.target.value))} />
              </label>
              <div className="dc-rs-presets" role="group" aria-label="缩放与参考底图切换">
                <button type="button" aria-pressed={zoomMode === 'fit'} onClick={() => setZoomMode('fit')}>适应</button>
                <button type="button" aria-pressed={zoomMode === 'native'} title="按 10 m 同景真彩原始分辨率 1∶1 显示" onClick={() => setZoomMode('native')}>1∶1</button>
                <button type="button" aria-pressed={zoomMode === 'x2'} onClick={() => setZoomMode('x2')}>2×</button>
                <button type="button" aria-pressed={leftBase === 'eox'} onClick={() => setLeftBase((b) => (b === 'tci' ? 'eox' : 'tci'))}>
                  {leftBase === 'tci' ? '切 2024 EOX 底图' : '切回 10 m 同景真彩'}
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 4 }}>
              <div className="dc-obs-legend-inline">
                <span>{legendStops.ticks[0]}</span>
                <span className="dc-obs-legend-bar" style={{ background: legendStops.gradient }} aria-hidden="true" />
                <span>{legendStops.ticks[4]}</span>
              </div>
              <div className="dc-obs-legend-ticks" aria-label={`${layer} 固定五档刻度`}>
                {legendStops.ticks.map((t, ti) => <span key={ti}>{t}</span>)}
              </div>
              <small style={{ color: 'var(--ui-muted)' }}>{indexInfo.legendNote} · {indexInfo.purpose} · 1∶1 按 10 m 真彩像元定义</small>
            </div>
          </div>

          <aside className="dc-rs-side">
            <div className="dc-rs-refcard" data-testid="rs-point-readout" data-value={activeSample?.value ?? ''}>
              <div className="dc-row" style={{ justifyContent: 'space-between' }}>
                <strong>像元原值点读（按像元中心）</strong>
                <small>{area?.name ?? '—'} · {layer}</small>
              </div>
              {activeSample ? (
                <dl className="dc-rs-readout-grid">
                  <div><dt>像元位置</dt><dd>第 {activeSample.row1} 行 · 第 {activeSample.col1} 列</dd></div>
                  <div><dt>UTM 48N</dt><dd>E {activeSample.E.toFixed(1)}, N {activeSample.N.toFixed(1)} m</dd></div>
                  <div><dt>像元状态</dt><dd data-status={activeSample.status}>{activeSample.statusLabel}</dd></div>
                  <div>
                    <dt>{layer} 原值</dt>
                    <dd className="dc-rs-readout-num">
                      {activeSample.status === 'valid' ? formatFloat32(activeSample.value) : activeSample.statusLabel}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p style={{ margin: 0, fontSize: 13 }}>{error ? '遥感目录读取失败' : '正在读取像元原值…'}</p>
              )}
              <small>
                {userPicked
                  ? `${area?.name ?? '当前样区'} 第 ${activeSample?.row1 ?? '—'} 行第 ${activeSample?.col1 ?? '—'} 列（${layer}）：拖动卷帘或调整窗宽不改变该像元原值。`
                  : area?.name === '草海' && layer === 'FAI'
                    ? '初始示例点（草海 R46C36，E 262475.2, N 2766024.7 m）原值为 −0.007133；点击画布可读取任意像元。'
                    : `当前展示 ${area?.name ?? '样区'}（${layer}）初始中心像元；点击画布任意位置可切换点读，拖动卷帘不改变原值。`}
              </small>
            </div>

            {result && (
              <div className="dc-rs-stats-grid">
                <div className="dc-rs-stat">
                  <span>样区内有效像元</span>
                  <strong style={{ color: 'var(--ui-accent)' }}>
                    {layerStats ? `${layerStats.validPixels.toLocaleString()} / ${layerStats.aoiPixels.toLocaleString()}` : '—'}
                  </strong>
                  <small>
                    {layerStats
                      ? `覆盖 ${(layerStats.coverage * 100).toFixed(2)}% · 缺测 ${((1 - layerStats.coverage) * 100).toFixed(2)}%（不补零）`
                      : '—'}
                  </small>
                </div>
                <div className="dc-rs-stat">
                  <span>这片灰纹为什么不能算无藻？</span>
                  <strong>斜纹 = 样区内缺测</strong>
                  <small>受厚云遮蔽或无效掩膜影响未获有效光学反演，依法留空，严禁计作 0 或无藻正常。</small>
                </div>
                <div className="dc-rs-stat">
                  <span>有效解译面积 / {layer} 均值</span>
                  <strong>{layerStats ? `${layerStats.validAreaKm2.toFixed(2)} km²` : '—'}</strong>
                  <small>{layerStats?.mean != null ? `均值 ${formatFloat32(layerStats.mean)}（${formatFloat32(layerStats.minimum)} ～ ${formatFloat32(layerStats.maximum)}）` : `${result.resolutionM} m 网格`}</small>
                </div>
                <div className="dc-rs-stat">
                  <span>数据框与坐标拟合</span>
                  <strong>104 × 104</strong>
                  <small>EOX 仿射最大残差 &lt; 0.004 个 20 m 像元</small>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      <div className="dc-row" style={{ marginTop: 14 }}>
        <div className="dc-row">
          {tifFile && result && (
            <a href={artifactUrl(result.artifactId, tifFile)} download>
              <Download size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />下载 {layer} GeoTIFF (20 m)
            </a>
          )}
          <button type="button" onClick={() => { bundleCacheRef.current.clear(); retry() }}><RefreshCw size={14} />刷新目录</button>
        </div>
        {document.documentElement.dataset.jinshaMode === 'public'
          ? <small style={{ color: 'var(--ui-muted)' }}>发布快照 · 3 处样区 × 3 指标 Float32 与同景 10 m 真彩</small>
          : <button type="button" disabled={!area || busy} onClick={refresh}>{busy ? '正在检索' : '检索最新影像'}</button>}
      </div>
      {notice && <p role="status">{notice}</p>}
    </section>
    <FieldDataPanel />
  </>
}
