import { addProtocol } from 'maplibre-gl'
import type { FeatureCollection } from 'geojson'
import { createTileCache } from './basin-tile-cache'
import { dianchiBasinScene, nearbyAsset, nearbyAt, nearbyPackages, nearbyVersion } from './nearby-assets'

export { dianchiBasinScene, nearbyAsset, nearbyAt, nearbyPackages, nearbyVersion }

const readTile = createTileCache(6 * 1024 * 1024)
const readAsset = createTileCache(8 * 1024 * 1024, 12)
const LAKE_DATUM_M = 1886.0
let cleanedBasinCache: { sha256: string; promise: Promise<{ width: number; height: number; rel: Float32Array }> } | null = null
let zeroTileCache: Promise<Blob> | null = null

function flatZeroTile() {
  if (zeroTileCache) return zeroTileCache
  zeroTileCache = (async () => {
    const canvas = new OffscreenCanvas(256, 256), ctx = canvas.getContext('2d')!
    const img = ctx.createImageData(256, 256)
    const d = img.data
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 128
      d[i + 1] = 0
      d[i + 2] = 0
      d[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    return canvas.convertToBlob({ type: 'image/png' })
  })()
  return zeroTileCache
}

export function loadBasinDemGrid(asset: typeof dianchiBasinScene.elevation, signal: AbortSignal) {
  if (cleanedBasinCache?.sha256 === asset.sha256) return cleanedBasinCache.promise
  const promise = (async () => {
    const bitmap = await createImageBitmap(await loadAsset(asset, signal), { colorSpaceConversion: 'none' })
    try {
      const width = bitmap.width, height = bitmap.height
      const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const px = ctx.getImageData(0, 0, width, height).data
      const raw = new Float32Array(width * height)
      for (let i = 0, p = 0; i < raw.length; i++, p += 4) {
        raw[i] = px[p] * 256 + px[p + 1] + px[p + 2] / 256 - 32768
      }
      const rel = new Float32Array(raw.length)
      const win = new Float32Array(9)
      const [bw, bs, be, bn] = asset.bounds
      const invW = (be - bw) / width, invH = (bn - bs) / height
      for (let y = 0; y < height; y++) {
        const lat = bn - (y + 0.5) * invH
        const edgeY = Math.min(y, height - 1 - y)
        for (let x = 0; x < width; x++) {
          const idx = y * width + x
          let v = raw[idx]
          if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
            const avg4 = (raw[idx - 1] + raw[idx + 1] + raw[idx - width] + raw[idx + width]) * 0.25
            if (Math.abs(v - avg4) > 20) {
              let k = 0
              for (let dy = -1; dy <= 1; dy++) {
                const row = (y + dy) * width
                for (let dx = -1; dx <= 1; dx++) win[k++] = raw[row + x + dx]
              }
              for (let a = 1; a < 9; a++) {
                const cur = win[a]
                let b = a - 1
                while (b >= 0 && win[b] > cur) {
                  win[b + 1] = win[b]
                  b--
                }
                win[b + 1] = cur
              }
              if (Math.abs(v - win[4]) > 35) v = win[4]
            }
          }
          const lon = bw + (x + 0.5) * invW
          if (lon >= 102.635 && lon <= 102.81 && lat >= 24.695 && lat <= 25.005 && v < 1885.5) {
            v = LAKE_DATUM_M
          }
          let r = v - LAKE_DATUM_M
          const dist = Math.min(x, width - 1 - x, edgeY)
          if (dist < 24) {
            r *= 0.5 * (1 - Math.cos((Math.PI * dist) / 24))
          }
          rel[idx] = r
        }
      }
      return { width, height, rel }
    } finally {
      bitmap.close()
    }
  })()
  cleanedBasinCache = { sha256: asset.sha256, promise }
  promise.catch(() => {
    if (cleanedBasinCache?.promise === promise) cleanedBasinCache = null
  })
  return promise
}

function loadAsset(asset: { file: string; sha256: string }, signal: AbortSignal) {
  return readAsset(asset.sha256, signal, async (sharedSignal) => {
    const response = await fetch(nearbyAsset(asset.file), { signal: sharedSignal })
    if (!response.ok) throw new Error('近景资料包读取失败')
    const bytes = await response.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    if (hash !== asset.sha256) throw new Error('近景资料包校验失败')
    return new Blob([bytes])
  })
}

let installed = false
export function nearbyProtocol() {
  if (installed) return
  installed = true
  addProtocol('jinsha-nearby', async (request, controller) => {
    const match = /^jinsha-nearby:\/\/([a-z]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(request.url)
    const id = match?.[1]
    const item = id === 'basin' ? { id: 'basin', elevation: dianchiBasinScene.elevation } : nearbyPackages.find((row) => row.id === id)
    if (!match || !item) throw new Error('未登记的近景高程')
    const z = Number(match[2]), x = Number(match[3]), y = Number(match[4])
    const asset = item.elevation as typeof dianchiBasinScene.elevation & { countY?: number }
    const countY = asset.countY ?? asset.count
    if (z !== asset.zoom || x < asset.x || x >= asset.x + asset.count || y < asset.y || y >= asset.y + countY) {
      if (id === 'basin' && z === asset.zoom) {
        const blank = await flatZeroTile()
        return { data: await blank.arrayBuffer() }
      }
      throw new Error('近景高程范围外')
    }
    if (id === 'basin') {
      const tile = await readTile(`${asset.sha256}/basin-v2/${z}/${x}/${y}`, controller.signal, async (signal) => {
        const grid = await loadBasinDemGrid(dianchiBasinScene.elevation, signal)
        signal.throwIfAborted()
        const canvas = new OffscreenCanvas(256, 256), ctx = canvas.getContext('2d')!
        const img = ctx.createImageData(256, 256), d = img.data
        const ox = (x - asset.x) * 256, oy = (y - asset.y) * 256
        for (let py = 0; py < 256; py++) {
          const srcRow = (oy + py) * grid.width + ox
          const dstRow = py * 256
          for (let px = 0; px < 256; px++) {
            const val = Math.max(0, Math.min(65535.996, grid.rel[srcRow + px] + 32768))
            const r = Math.floor(val / 256)
            const rem = val - r * 256
            const g = Math.floor(rem)
            const b = Math.floor((rem - g) * 256)
            const o = (dstRow + px) * 4
            d[o] = r
            d[o + 1] = g
            d[o + 2] = b
            d[o + 3] = 255
          }
        }
        ctx.putImageData(img, 0, 0)
        return canvas.convertToBlob({ type: 'image/png' })
      })
      return { data: await tile.arrayBuffer() }
    }
    const tile = await readTile(`${asset.sha256}/${id}/${z}/${x}/${y}`, controller.signal, async (signal) => {
      const bitmap = await createImageBitmap(await loadAsset(asset, signal), { colorSpaceConversion: 'none' })
      try {
        const canvas = new OffscreenCanvas(256, 256), ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, (x - asset.x) * 256, (y - asset.y) * 256, 256, 256, 0, 0, 256, 256)
        signal.throwIfAborted()
        return await canvas.convertToBlob({ type: 'image/png' })
      } finally {
        bitmap.close()
      }
    })
    return { data: await tile.arrayBuffer() }
  })
}

export async function loadWaterReference(signal: AbortSignal): Promise<FeatureCollection | null> {
  const refAsset = (dianchiBasinScene as typeof dianchiBasinScene & { waterReference?: { file: string; sha256: string } }).waterReference
  if (!refAsset) return null
  const blob = await loadAsset(refAsset, signal)
  const text = await blob.text()
  return JSON.parse(text) as FeatureCollection
}

export async function loadOverview(signal: AbortSignal): Promise<{ imageryOk: boolean; elevationOk: boolean; degraded: string[] }> {
  const [imgRes, demRes] = await Promise.allSettled([
    loadAsset(dianchiBasinScene.imagery, signal),
    loadAsset(dianchiBasinScene.elevation, signal),
  ])
  const degraded: string[] = []
  const imageryOk = imgRes.status === 'fulfilled'
  const elevationOk = demRes.status === 'fulfilled'
  if (!imageryOk) degraded.push('全湖概览底图未加载，已保留简化水体轮廓')
  if (!elevationOk) degraded.push('全湖高程未加载，已保留平面格网读数')
  return { imageryOk, elevationOk, degraded }
}

export async function loadSite(
  siteId: string,
  signal: AbortSignal
): Promise<{ siteId: string; name: string; imageryOk: boolean; elevationOk: boolean; degradedReason: string | null }> {
  const item = nearbyPackages.find((row) => row.id === siteId)
  if (!item) return { siteId, name: siteId, imageryOk: false, elevationOk: false, degradedReason: '未登记样区' }
  const [imgRes, demRes] = await Promise.allSettled([
    loadAsset(item.imagery, signal),
    loadAsset(item.elevation, signal),
  ])
  const imageryOk = imgRes.status === 'fulfilled'
  const elevationOk = demRes.status === 'fulfilled'
  const missing: string[] = []
  if (!imageryOk) missing.push('局部影像')
  if (!elevationOk) missing.push('局部高程')
  const degradedReason = missing.length ? `${item.name}${missing.join('与')}未加载，已沿用全湖地形与可读数格网` : null
  return { siteId: item.id, name: item.name, imageryOk, elevationOk, degradedReason }
}

export async function loadDetail(closeupId: string, signal: AbortSignal): Promise<boolean> {
  const closeups = (dianchiBasinScene as { closeups?: { id: string; file: string; sha256: string }[] }).closeups ?? []
  const asset = closeups.find((c) => c.id === closeupId)
  if (!asset) return false
  try {
    await loadAsset(asset, signal)
    return true
  } catch {
    return false
  }
}

export async function prefetchNearby(lon: number, lat: number, zoom: number, signal: AbortSignal) {
  const item = nearbyAt(lon, lat)
  if (!item) return
  await Promise.allSettled([item.imagery, ...(zoom >= 12 ? [item.elevation] : [])].map((asset) => loadAsset(asset, signal)))
}

export async function prefetchBasinScene(signal: AbortSignal) {
  return loadOverview(signal)
}
