import type { FeatureCollection } from 'geojson'
import { createTileCache } from './basin-tile-cache'
import manifest from '../public/nearby/v1/manifest.json'
import basinScene from '../public/nearby/v1/basin-scene.json'

const readAsset = createTileCache(8 * 1024 * 1024, 12)

export const nearbyPackages = manifest.packages
export const nearbyVersion = manifest.version
export const dianchiBasinScene = basinScene

export const nearbyAsset = (file: string) => {
  const scene = basinScene as typeof basinScene & { waterReference?: { file: string; sha256: string } }
  const all = [
    ...nearbyPackages.flatMap((item) => [item.imagery, item.elevation]),
    scene.imagery,
    scene.elevation,
    ...(scene.waterReference ? [scene.waterReference] : []),
    ...(scene.buildings ? [scene.buildings] : []),
    ...(scene.closeups ?? []),
  ]
  const hash = all.find((asset) => asset.file === file)?.sha256
  return new URL('nearby/v1/' + file + '?v=' + (hash ?? nearbyVersion), new URL(import.meta.env.BASE_URL, window.location.href)).href
}

export const nearbyAt = (lon: number, lat: number) =>
  nearbyPackages.find((item) => {
    const [w, s, e, n] = item.imagery.bounds
    return lon >= w && lon <= e && lat >= s && lat <= n
  })

export function loadAsset(asset: { file: string; sha256: string }, signal: AbortSignal) {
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

export async function loadWaterReference(signal: AbortSignal): Promise<FeatureCollection | null> {
  const refAsset = (dianchiBasinScene as typeof dianchiBasinScene & { waterReference?: { file: string; sha256: string } }).waterReference
  if (!refAsset) return null
  const blob = await loadAsset(refAsset, signal)
  const text = await blob.text()
  return JSON.parse(text) as FeatureCollection
}
